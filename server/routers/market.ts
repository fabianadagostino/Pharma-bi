import { z } from "zod";
import { and, asc, eq, ilike, max, sql, sum } from "drizzle-orm";
import { authenticatedProcedure, router } from "../_core/trpc";
import { medications, municipalities, sngpcData } from "../../drizzle-pg/schema";
import { getPgDb } from "../db-pg";
import { medicationSearchWhere } from "../medicationSearch";
import {
  buildClusterMedianRates,
  buildStateMedianRates,
  describePeerCluster,
  ratePerThousand,
  relativeDemandIndex,
  resolvePeerReferenceRate,
} from "../../shared/marketMetrics";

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

export type MarketMunicipalityRow = {
  ibgeCode: string;
  name: string;
  state: string;
  units: number;
  population: number | null;
  idh: number | null;
  ratePerThousand: number | null;
  /** Índice vs média agregada do recorte (Brasil ou UF filtrada). */
  index: number | null;
  /** Índice vs mediana de municípios parecidos (UF + faixa de população + faixa de IDH). */
  peerIndex: number | null;
  peerClusterLabel: string | null;
  peerReferenceRate: number | null;
  peerReferenceSource: "cluster" | "state" | "national" | null;
  lat: number | null;
  lng: number | null;
};

export const marketRouter = router({
  relativeDemand: authenticatedProcedure
    .input(
      z
        .object({
          medicationId: z.number().optional(),
          search: z.string().min(2).optional(),
          state: z.string().length(2).optional(),
        })
        .refine((v) => v.medicationId != null || (v.search?.trim().length ?? 0) >= 2, {
          message: "Informe medicationId ou search com ao menos 2 caracteres",
        }),
    )
    .query(async ({ input }) => {
      const db = getPgDb();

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
          return { found: false as const, message: "Medicamento não encontrado no cadastro CMED." };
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
        return { found: false as const, message: "Medicamento não encontrado no cadastro CMED." };
      }

      const token = primaryIngredientToken(med.activeIngredient);
      const ingredientPattern = `%${token}%`;

      const [meta] = await db
        .select({
          latestMonth: max(sngpcData.yearMonth),
          totalUnits: sum(sngpcData.totalUnits),
        })
        .from(sngpcData)
        .where(ilike(sngpcData.activeIngredient, ingredientPattern));

      if (!meta?.totalUnits || Number(meta.totalUnits) === 0) {
        return {
          found: true as const,
          medication: med,
          activeIngredient: med.activeIngredient,
          searchToken: token,
          latestMonth: meta?.latestMonth ?? null,
          populationYear: 2026,
          national: {
            totalUnits: 0,
            totalPopulation: 0,
            ratePerThousand: null as number | null,
          },
          municipalities: [] as MarketMunicipalityRow[],
          message:
            "Sem dados SNGPC para este princípio ativo. Importe com scripts/import-sngpc-month.mjs.",
        };
      }

      const cityRows = await db
        .select({
          cityIbge: sngpcData.cityIbge,
          state: sngpcData.state,
          units: sql<number>`coalesce(sum(${sngpcData.totalUnits}), 0)::int`,
          name: municipalities.name,
          population: municipalities.population,
          idh: municipalities.idh,
          lat: municipalities.lat,
          lng: municipalities.lng,
        })
        .from(sngpcData)
        .innerJoin(municipalities, eq(municipalities.ibgeCode, sngpcData.cityIbge))
        .where(
          input.state
            ? and(
              ilike(sngpcData.activeIngredient, ingredientPattern),
              eq(municipalities.state, input.state),
            )
            : ilike(sngpcData.activeIngredient, ingredientPattern),
        )
        .groupBy(
          sngpcData.cityIbge,
          sngpcData.state,
          municipalities.name,
          municipalities.population,
          municipalities.idh,
          municipalities.lat,
          municipalities.lng,
        );

      let nationalUnits = 0;
      let nationalPop = 0;
      const municipalitiesOut: MarketMunicipalityRow[] = [];

      for (const row of cityRows) {
        const units = row.units ?? 0;
        if (units <= 0) continue;
        const pop = row.population ?? null;
        const idhRaw = row.idh != null ? Number(row.idh) : null;
        const idh = idhRaw != null && Number.isFinite(idhRaw) ? idhRaw : null;
        if (pop != null && pop > 0) {
          nationalUnits += units;
          nationalPop += pop;
        }
        municipalitiesOut.push({
          ibgeCode: row.cityIbge,
          name: row.name,
          state: row.state,
          units,
          population: pop,
          idh,
          ratePerThousand: pop != null && pop > 0 ? ratePerThousand(units, pop) : null,
          index: null,
          peerIndex: null,
          peerClusterLabel: null,
          peerReferenceRate: null,
          peerReferenceSource: null,
          lat: row.lat,
          lng: row.lng,
        });
      }

      const nationalRate =
        nationalPop > 0 ? ratePerThousand(nationalUnits, nationalPop) : null;

      const peerRows = municipalitiesOut.map((m) => ({
        state: m.state,
        population: m.population,
        idh: m.idh,
        ratePerThousand: m.ratePerThousand,
      }));
      const { medians: clusterMedians, sizes: clusterSizes } = buildClusterMedianRates(peerRows);
      const { medians: stateMedians, sizes: stateSizes } = buildStateMedianRates(peerRows);

      for (const m of municipalitiesOut) {
        if (m.ratePerThousand != null && nationalRate != null) {
          m.index = relativeDemandIndex(m.ratePerThousand, nationalRate);
        }
        if (m.ratePerThousand != null && m.population != null && m.population > 0 && nationalRate != null) {
          m.peerClusterLabel = describePeerCluster(m.state, m.population, m.idh);
          const ref = resolvePeerReferenceRate(
            m.state,
            m.population,
            m.idh,
            clusterMedians,
            clusterSizes,
            stateMedians,
            stateSizes,
            nationalRate,
          );
          m.peerReferenceRate = ref.rate;
          m.peerReferenceSource = ref.source;
          m.peerIndex = relativeDemandIndex(m.ratePerThousand, ref.rate);
        }
      }

      municipalitiesOut.sort((a, b) => (b.peerIndex ?? -1) - (a.peerIndex ?? -1));

      const withPopulation = municipalitiesOut.filter((m) => m.population != null && m.population > 0);
      const withoutPopulation = municipalitiesOut.length - withPopulation.length;

      return {
        found: true as const,
        medication: med,
        activeIngredient: med.activeIngredient,
        searchToken: token,
        latestMonth: meta.latestMonth,
        populationYear: 2026,
        referenceScope: input.state ? (`state:${input.state}` as const) : ("country" as const),
        national: {
          totalUnits: nationalUnits,
          totalPopulation: nationalPop,
          ratePerThousand: nationalRate,
        },
        municipalities: municipalitiesOut,
        peerMethodology: {
          clusterFields: ["UF", "faixa de população", "faixa de IDH (quando cadastrado)"],
          minClusterSize: 3,
          fallback: "mediana do estado → média agregada do recorte",
        },
        stats: {
          withIndex: withPopulation.length,
          withPeerIndex: municipalitiesOut.filter((m) => m.peerIndex != null).length,
          withoutPopulation,
          withoutIdh: municipalitiesOut.filter((m) => m.population && m.idh == null).length,
        },
        message:
          withoutPopulation > 0
            ? `${withoutPopulation} município(s) com volume SNGPC mas sem população IBGE — rode pnpm run backfill:mun-population.`
            : null,
      };
    }),

  /**
   * Série temporal de um princípio ativo por mês.
   * Se cityIbge for passado, retorna a série de um município específico.
   * Se state for passado, agrega todos os municípios do estado.
   * Sem filtro geográfico: agrega o Brasil inteiro.
   */
  timeSeries: authenticatedProcedure
    .input(
      z.object({
        medicationId: z.number().optional(),
        search: z.string().min(2).optional(),
        cityIbge: z.string().optional(),
        state: z.string().length(2).optional(),
      }).refine(v => v.medicationId != null || (v.search?.trim().length ?? 0) >= 2, {
        message: "Informe medicationId ou search",
      }),
    )
    .query(async ({ input }) => {
      const db = getPgDb();

      let activeIngredient: string | null = null;
      let medName: string | null = null;

      if (input.medicationId) {
        const [row] = await db
          .select({ activeIngredient: medications.activeIngredient, name: medications.name })
          .from(medications)
          .where(eq(medications.id, input.medicationId))
          .limit(1);
        if (row) { activeIngredient = row.activeIngredient; medName = row.name; }
      } else if (input.search) {
        const searchWhere = medicationSearchWhere(input.search.trim());
        if (searchWhere) {
          const [row] = await db
            .select({ activeIngredient: medications.activeIngredient, name: medications.name })
            .from(medications)
            .where(searchWhere)
            .orderBy(medications.name)
            .limit(1);
          if (row) { activeIngredient = row.activeIngredient; medName = row.name; }
        }
      }

      if (!activeIngredient) {
        return { found: false as const, message: "Medicamento não encontrado." };
      }

      const token = primaryIngredientToken(activeIngredient);
      const pattern = `%${token}%`;

      const geoFilter = input.cityIbge
        ? and(ilike(sngpcData.activeIngredient, pattern), eq(sngpcData.cityIbge, input.cityIbge))
        : input.state
          ? and(ilike(sngpcData.activeIngredient, pattern), eq(sngpcData.state, input.state))
          : ilike(sngpcData.activeIngredient, pattern);

      const rows = await db
        .select({
          yearMonth: sngpcData.yearMonth,
          units: sql<number>`sum(${sngpcData.totalUnits})::int`,
          municipalities: sql<number>`count(distinct ${sngpcData.cityIbge})::int`,
        })
        .from(sngpcData)
        .where(geoFilter)
        .groupBy(sngpcData.yearMonth)
        .orderBy(asc(sngpcData.yearMonth));

      if (rows.length === 0) {
        return { found: true as const, medicationName: medName, activeIngredient, series: [], message: "Sem dados para o período." };
      }

      // Calcular variação MoM
      const series = rows.map((r, i) => {
        const prev = i > 0 ? rows[i - 1] : null;
        const momPct = prev && prev.units > 0
          ? parseFloat(((r.units / prev.units - 1) * 100).toFixed(1))
          : null;
        return { yearMonth: r.yearMonth, units: r.units, municipalities: r.municipalities, momPct };
      });

      return { found: true as const, medicationName: medName, activeIngredient, series, message: null };
    }),

  /** Lista de meses disponíveis no SNGPC. */
  availableMonths: authenticatedProcedure.query(async () => {
    const db = getPgDb();
    const rows = await db
      .selectDistinct({ yearMonth: sngpcData.yearMonth })
      .from(sngpcData)
      .orderBy(asc(sngpcData.yearMonth));
    return rows.map(r => r.yearMonth);
  }),
});