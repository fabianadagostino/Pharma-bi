import { z } from "zod";
import { eq, ilike, isNotNull, or, sql, sum, max, and } from "drizzle-orm";
import { authenticatedProcedure, router } from "../_core/trpc";
import { chains, medications, municipalities, pharmacies, sngpcData } from "../../drizzle-pg/schema";
import { getPgDb } from "../db-pg";
import { medicationSearchWhere } from "../medicationSearch";
import {
  haversineKm,
  MAX_PHARMACY_KM_FROM_MUNICIPALITY,
  normalizePharmacyCoords,
} from "../../shared/pharmacyCoords";
import {
  buildRootStoreCounts,
  computeCityPharmacyShares,
  neighborhoodDisplayLabel,
} from "../../shared/pharmacyShare";

const heatGranularitySchema = z.enum(["state", "region", "city", "pharmacy"]);

export type HeatGranularity = z.infer<typeof heatGranularitySchema>;

export type HeatRegion = {
  id: string;
  label: string;
  state: string;
  cityIbge?: string;
  value: number;
  population: number | null;
  lat: number | null;
  lng: number | null;
  /** Unidades no mês imediatamente anterior ao filtrado (null quando "todos os meses"). */
  prevValue?: number | null;
  /** Variação % vs mês anterior (null quando não há base de comparação). */
  pctChange?: number | null;
};

export type HeatPoint = {
  id: string;
  label: string;
  state: string;
  cityIbge: string;
  value: number;
  lat: number;
  lng: number;
  address?: string | null;
  coordSuspect?: boolean;
  /** Fração do SNGPC municipal atribuída a esta loja (0–1). */
  share?: number;
  /** Porte inferido da rede (raiz CNPJ). */
  tier?: "large" | "regional" | "independent";
  /** Nome da rede (chains.name), apenas para tier large/regional. */
  chainName?: string | null;
  /** ID da rede (chains.id), para selecionar a logo correta no cliente. */
  chainId?: number | null;
  /** Porte da rede conforme tabela chains (autoridade), não inferido por CNPJ. */
  chainTier?: "large" | "regional" | "independent" | null;
};

function primaryIngredientToken(activeIngredient: string): string {
  const normalized = activeIngredient
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toUpperCase()
    .replace(/^CLORIDRATO\s+DE\s+/i, "")
    .replace(/^CLORIDRATO\s+/i, "")
    .trim();
  return normalized.split(/\s+/)[0] ?? normalized;
}

export function distributeByPharmacies(
  cityTotals: Map<string, number>,
  pharmRows: Array<{
    id: number;
    name: string;
    cnpj: string;
    cityIbge: string;
    state: string;
    neighborhood: string | null;
    address: string | null;
    lat: number | null;
    lng: number | null;
    coordSuspect?: boolean;
    chainName?: string | null;
    chainId?: number | null;
    chainTier?: "large" | "regional" | "independent" | null;
  }>,
  mode: "neighborhood" | "pharmacy",
): { regions: HeatRegion[]; points: HeatPoint[]; estimated: boolean } {
  const byCity = new Map<string, typeof pharmRows>();
  for (const p of pharmRows) {
    if (p.lat == null || p.lng == null) continue;
    if (!cityTotals.has(p.cityIbge) || (cityTotals.get(p.cityIbge) ?? 0) <= 0) continue;
    const list = byCity.get(p.cityIbge) ?? [];
    list.push(p);
    byCity.set(p.cityIbge, list);
  }

  const rootCounts = buildRootStoreCounts(pharmRows);

  const points: HeatPoint[] = [];
  const neighborhoodAgg = new Map<
    string,
    { id: string; label: string; state: string; cityIbge: string; value: number; latSum: number; lngSum: number; n: number }
  >();

  for (const [cityIbge, list] of byCity) {
    const cityTotal = cityTotals.get(cityIbge) ?? 0;
    const shares = computeCityPharmacyShares(
      cityTotal,
      list.map((p) => ({ id: p.id, cnpj: p.cnpj, neighborhood: p.neighborhood })),
      rootCounts,
    );
    const byId = new Map(shares.map((s) => [s.id, s]));

    for (const p of list) {
      const alloc = byId.get(String(p.id));
      const value = alloc?.value ?? 0;
      points.push({
        id: String(p.id),
        label: p.name?.trim() || neighborhoodDisplayLabel(p.neighborhood),
        state: p.state,
        cityIbge,
        value,
        lat: p.lat!,
        lng: p.lng!,
        address: p.address,
        coordSuspect: p.coordSuspect,
        share: alloc?.share,
        tier: alloc?.tier,
        chainName: p.chainName ?? null,
        chainId: p.chainId ?? null,
        chainTier: p.chainTier ?? null,
      });

      const nb = neighborhoodDisplayLabel(p.neighborhood);
      const nbKey = `${cityIbge}|${nb}`;
      const cur = neighborhoodAgg.get(nbKey) ?? {
        id: nbKey,
        label: nb,
        state: p.state,
        cityIbge,
        value: 0,
        latSum: 0,
        lngSum: 0,
        n: 0,
      };
      cur.value += value;
      cur.latSum += p.lat!;
      cur.lngSum += p.lng!;
      cur.n += 1;
      neighborhoodAgg.set(nbKey, cur);
    }
  }

  const regions: HeatRegion[] = [...neighborhoodAgg.values()].map((n) => ({
    id: n.id,
    label: n.label,
    state: n.state,
    cityIbge: n.cityIbge,
    value: Math.round(n.value),
    population: null,
    lat: n.n ? n.latSum / n.n : null,
    lng: n.n ? n.lngSum / n.n : null,
  }));

  if (mode === "pharmacy") {
    return { regions: [], points, estimated: true };
  }
  return { regions, points: [], estimated: true };
}

export const mapRouter = router({
  medicationHeatmap: authenticatedProcedure
    .input(
      z
        .object({
          medicationId: z.number().optional(),
          search: z.string().min(2).optional(),
          granularities: z.array(heatGranularitySchema).min(1).max(4).default(["state"]),
          months: z.number().min(1).max(24).default(12),
          /** Filtrar por um mês específico (YYYYMM). Sem esse campo, usa todos os meses. */
          yearMonth: z.string().regex(/^\d{6}$/).optional(),
        })
        .refine((v) => v.medicationId != null || (v.search?.trim().length ?? 0) >= 2, {
          message: "Informe medicationId ou search com ao menos 2 caracteres",
        }),
    )
    .query(async ({ input }) => {
      const db = getPgDb();
      const granularities = [...new Set(input.granularities)];
      const want = (g: HeatGranularity) => granularities.includes(g);

      let med:
        | { id: number; name: string; activeIngredient: string; presentation: string | null }
        | undefined;
      if (input.medicationId) {
        const [row] = await db
          .select({
            id: medications.id,
            name: medications.name,
            activeIngredient: medications.activeIngredient,
            presentation: medications.presentation,
          })
          .from(medications)
          .where(eq(medications.id, input.medicationId))
          .limit(1);
        med = row;
      } else if (input.search) {
        const searchWhere = medicationSearchWhere(input.search.trim());
        if (!searchWhere) {
          return {
            found: false as const,
            message: "Medicamento não encontrado no cadastro CMED.",
          };
        }
        const [row] = await db
          .select({
            id: medications.id,
            name: medications.name,
            activeIngredient: medications.activeIngredient,
            presentation: medications.presentation,
          })
          .from(medications)
          .where(searchWhere)
          .orderBy(medications.name)
          .limit(1);
        med = row;
      }

      if (!med) {
        return {
          found: false as const,
          message: "Medicamento não encontrado no cadastro CMED.",
        };
      }

      const token = primaryIngredientToken(med.activeIngredient);
      const ingredientPattern = `%${token}%`;

      const baseWhere = input.yearMonth
        ? and(ilike(sngpcData.activeIngredient, ingredientPattern), eq(sngpcData.yearMonth, input.yearMonth))
        : ilike(sngpcData.activeIngredient, ingredientPattern);

      const [meta] = await db
        .select({
          totalUnits: sum(sngpcData.totalUnits),
          cityCount: sql<number>`count(distinct ${sngpcData.cityIbge})::int`,
          latestMonth: max(sngpcData.yearMonth),
        })
        .from(sngpcData)
        .where(baseWhere);

      if (!meta?.cityCount || Number(meta.cityCount) === 0) {
        return {
          found: true as const,
          medication: med,
          activeIngredient: med.activeIngredient,
          searchToken: token,
          granularities,
          latestMonth: null,
          totalUnits: 0,
          maxValue: 0,
          layers: {
            state: [] as HeatRegion[],
            city: [] as HeatRegion[],
            pharmacy: [] as HeatPoint[],
          },
          pharmacies: [] as HeatPoint[],
          estimated: false,
          source: "sngpc" as const,
          message:
            "Sem dados SNGPC agregados para este princípio ativo. Importe um mês com scripts/import-sngpc-month.mjs (controlados/antimicrobianos).",
        };
      }

      const cityRows = await db
        .select({
          cityIbge: sngpcData.cityIbge,
          state: sngpcData.state,
          value: sql<number>`coalesce(sum(${sngpcData.totalUnits}), 0)::int`,
          name: municipalities.name,
          population: municipalities.population,
          lat: municipalities.lat,
          lng: municipalities.lng,
        })
        .from(sngpcData)
        .leftJoin(municipalities, eq(municipalities.ibgeCode, sngpcData.cityIbge))
        .where(baseWhere)
        .groupBy(
          sngpcData.cityIbge,
          sngpcData.state,
          municipalities.name,
          municipalities.population,
          municipalities.lat,
          municipalities.lng,
        );

      const cityTotals = new Map(cityRows.map((r) => [r.cityIbge, r.value ?? 0]));

      // Variação MoM: se o usuário filtrou por um mês, calcula o mês anterior
      // efetivamente presente no banco (não necessariamente o mês-1 do calendário,
      // para evitar "variação nula" quando a importação pulou um mês).
      let prevCityTotals = new Map<string, number>();
      let prevStateTotals = new Map<string, number>();
      let prevMonth: string | null = null;
      if (input.yearMonth) {
        const [prev] = await db
          .select({ ym: max(sngpcData.yearMonth) })
          .from(sngpcData)
          .where(
            and(
              ilike(sngpcData.activeIngredient, ingredientPattern),
              sql`${sngpcData.yearMonth} < ${input.yearMonth}`,
            ),
          );
        prevMonth = (prev?.ym as string | null) ?? null;
        if (prevMonth) {
          const prevRows = await db
            .select({
              cityIbge: sngpcData.cityIbge,
              state: sngpcData.state,
              value: sql<number>`coalesce(sum(${sngpcData.totalUnits}), 0)::int`,
            })
            .from(sngpcData)
            .where(
              and(
                ilike(sngpcData.activeIngredient, ingredientPattern),
                eq(sngpcData.yearMonth, prevMonth),
              ),
            )
            .groupBy(sngpcData.cityIbge, sngpcData.state);
          for (const r of prevRows) {
            prevCityTotals.set(r.cityIbge, r.value ?? 0);
            prevStateTotals.set(r.state, (prevStateTotals.get(r.state) ?? 0) + (r.value ?? 0));
          }
        }
      }

      const pct = (cur: number, prev: number): number | null => {
        if (!input.yearMonth || !prevMonth) return null;
        if (prev === 0) return cur > 0 ? 100 : 0;
        return ((cur - prev) / prev) * 100;
      };

      const pharmRowsRaw = await db
        .select({
          id: pharmacies.id,
          name: pharmacies.name,
          cnpj: pharmacies.cnpj,
          address: pharmacies.address,
          cityIbge: pharmacies.cityIbge,
          state: pharmacies.state,
          neighborhood: pharmacies.neighborhood,
          lat: pharmacies.lat,
          lng: pharmacies.lng,
          munLat: municipalities.lat,
          munLng: municipalities.lng,
          chainName: chains.name,
          chainId: chains.id,
          chainTier: chains.tier,
        })
        .from(pharmacies)
        .leftJoin(municipalities, eq(municipalities.ibgeCode, pharmacies.cityIbge))
        .leftJoin(chains, eq(chains.id, pharmacies.chainId))
        .where(and(isNotNull(pharmacies.lat), isNotNull(pharmacies.lng)));

      const pharmRows = pharmRowsRaw.flatMap((row) => {
        const norm = normalizePharmacyCoords(row.lat!, row.lng!);
        if (!norm) return [];
        let coordSuspect = false;
        if (row.munLat != null && row.munLng != null) {
          const km = haversineKm(norm.lat, norm.lng, row.munLat, row.munLng);
          if (km > MAX_PHARMACY_KM_FROM_MUNICIPALITY) return [];
          if (km > 18) coordSuspect = true;
        }
        return [{
          id: row.id,
          name: row.name,
          cnpj: row.cnpj,
          address: row.address,
          cityIbge: row.cityIbge,
          state: row.state,
          neighborhood: row.neighborhood,
          lat: norm.lat,
          lng: norm.lng,
          coordSuspect,
          chainName: row.chainName ?? null,
          chainId: row.chainId ?? null,
          chainTier: row.chainTier ?? null,
        }];
      });

      const pharmacyEstimates = want("pharmacy")
        ? distributeByPharmacies(cityTotals, pharmRows, "pharmacy").points
        : [];

      const layerState: HeatRegion[] = [];
      const layerCity: HeatRegion[] = [];
      let layerPharmacy: HeatPoint[] = [];
      let estimated = pharmacyEstimates.length > 0;

      {
        const byState = new Map<string, { value: number; latSum: number; lngSum: number; n: number }>();
        for (const c of cityRows) {
          const cur = byState.get(c.state) ?? { value: 0, latSum: 0, lngSum: 0, n: 0 };
          cur.value += c.value ?? 0;
          if (c.lat != null && c.lng != null) {
            cur.latSum += c.lat;
            cur.lngSum += c.lng;
            cur.n += 1;
          }
          byState.set(c.state, cur);
        }
        layerState.push(
          ...[...byState.entries()].map(([state, agg]) => {
            const prevValue = input.yearMonth ? (prevStateTotals.get(state) ?? 0) : null;
            return {
              id: state,
              label: state,
              state,
              value: agg.value,
              population: null,
              lat: agg.n ? agg.latSum / agg.n : null,
              lng: agg.n ? agg.lngSum / agg.n : null,
              prevValue,
              pctChange: prevValue != null ? pct(agg.value, prevValue) : null,
            };
          }),
        );
      }

      layerCity.push(
        ...cityRows.map((c) => {
          const prevValue = input.yearMonth ? (prevCityTotals.get(c.cityIbge) ?? 0) : null;
          return {
            id: c.cityIbge,
            label: c.name ?? c.cityIbge,
            state: c.state,
            cityIbge: c.cityIbge,
            value: c.value ?? 0,
            population: c.population ?? null,
            lat: c.lat,
            lng: c.lng,
            prevValue,
            pctChange: prevValue != null ? pct(c.value ?? 0, prevValue) : null,
          };
        }),
      );

      if (want("pharmacy")) {
        layerPharmacy = distributeByPharmacies(cityTotals, pharmRows, "pharmacy").points;
      }

      const maxValue = Math.max(
        ...(want("state") ? layerState.map((r) => r.value) : []),
        ...(want("city") || want("region") ? layerCity.map((r) => r.value) : []),
        ...(want("pharmacy") ? layerPharmacy.map((p) => p.value) : []),
        ...(want("pharmacy") ? pharmacyEstimates.map((p) => p.value) : []),
        1,
      );

      return {
        found: true as const,
        medication: med,
        activeIngredient: med.activeIngredient,
        searchToken: token,
        granularities,
        latestMonth: meta.latestMonth,
        prevMonth,
        totalUnits: Number(meta.totalUnits ?? 0),
        maxValue,
        layers: {
          state: layerState,
          city: layerCity,
          pharmacy: layerPharmacy,
        },
        pharmacies: pharmacyEstimates,
        estimated,
        source: "sngpc" as const,
        message: estimated
          ? "Farmácias: estimativa ponderada (SNGPC município × porte da rede CNPJ + densidade do bairro)."
          : null,
      };
    }),
});