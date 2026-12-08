import { z } from "zod";
import { primaryIngredientToken } from "@shared/ingredientToken";
import { and, asc, eq, ilike, inArray, isNotNull, max, sql, sum } from "drizzle-orm";
import { authenticatedProcedure, router } from "../_core/trpc";
import { chains, medications, municipalities, pharmacies, sngpcData } from "../../drizzle-pg/schema";
import { getPgDb } from "../db-pg";
import { medicationSearchWhere, unaccent } from "../medicationSearch";
import { wordRegex } from "./pricing";
import { getSngpcMonths } from "../sngpcMonths";
import {
  haversineKm,
  MAX_PHARMACY_KM_FROM_MUNICIPALITY,
  normalizePharmacyCoords,
} from "../../shared/pharmacyCoords";
import { distributeByPharmacies } from "./map";
import {
  buildClusterMedianRates,
  buildStateMedianRates,
  describePeerCluster,
  ratePerThousand,
  relativeDemandIndex,
  resolvePeerReferenceRate,
} from "../../shared/marketMetrics";

/** Mês anterior abaixo disso não gera MoM confiável (ex.: 3 → 900 un. = +30.000%). */
const MIN_MOM_BASE = 100;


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
      // Princípio ativo como palavra inteira e sem acento (antes: trecho do nome, "CITALOPRAM"
      // somava ESCITALOPRAM). Período: só o último mês completo (antes: todo o histórico,
      // incluindo meses parciais, com rótulo do mês mais recente).
      const ingredientMatch = sql`${unaccent(sngpcData.activeIngredient)} ~* ${wordRegex(token)}`;
      const refMonth = (await getSngpcMonths(db)).full[0] ?? null;
      const monthMatch = sql`${sngpcData.yearMonth} = ${refMonth ?? ""}`;

      const [meta] = await db
        .select({
          latestMonth: sql<string | null>`${refMonth}::text`,
          totalUnits: sum(sngpcData.totalUnits),
        })
        .from(sngpcData)
        .where(and(ingredientMatch, monthMatch));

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
            ? and(ingredientMatch, monthMatch, eq(municipalities.state, input.state))
            : and(ingredientMatch, monthMatch),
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
      // Mesma regra da página: palavra inteira, sem acento, só meses completos.
      const { full: fullMonths } = await getSngpcMonths(db);
      const match = and(
        sql`${unaccent(sngpcData.activeIngredient)} ~* ${wordRegex(token)}`,
        fullMonths.length ? inArray(sngpcData.yearMonth, fullMonths) : sql`false`,
      );

      const geoFilter = input.cityIbge
        ? and(match, eq(sngpcData.cityIbge, input.cityIbge))
        : input.state
          ? and(match, eq(sngpcData.state, input.state))
          : match;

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

  /**
   * Demanda agregada por região (todos os princípios ativos somados) para
   * alimentar o modo "Alta demanda" do mapa.
   *
   * Cada região vem com value (unidades do mês), prevValue, pctChange e um
   * score 0–100. O score usa a MESMA fórmula do productionPriority
   * (50% volume + 30% MoM + 20% /mil hab) mas a nível de região agregada.
   *
   * Compatível com HeatPayload do MapView (campos extras ficam em `score`).
   */
  demandByRegion: authenticatedProcedure
    .input(
      z.object({
        state: z.string().length(2).optional(),
        /** Opcional: filtra por princípio ativo (token simples, ILIKE %x%). */
        activeIngredient: z.string().min(2).optional(),
        /** Se true, também rateia as unidades por drogaria (aproximação). */
        includePharmacy: z.boolean().default(false),
      }),
    )
    .query(async ({ input }) => {
      const db = getPgDb();

      // Reusa a heurística de mês cheio (>=60% da mediana).
      const monthRows = await db.execute(sql`
        SELECT "yearMonth", sum("totalUnits")::bigint AS units
        FROM "sngpcData"
        GROUP BY "yearMonth"
        ORDER BY "yearMonth" DESC
      `);
      const allMonths = (monthRows.rows as { yearMonth: string; units: string }[]).map(r => ({
        ym: r.yearMonth,
        units: Number(r.units),
      }));
      type RegionItem = {
        id: string; label: string; state: string; cityIbge?: string;
        value: number; population: number | null; lat: number | null; lng: number | null;
        prevValue: number | null; pctChange: number | null; score: number;
      };
      type EmptyPayload = {
        curMonth: string | null; prevMonth: string | null;
        state: RegionItem[]; city: RegionItem[];
        pharmacy: Awaited<ReturnType<typeof distributeByPharmacies>>["points"];
        maxValue: number; estimated: boolean;
        appliedIngredient: string | null; filterIgnored: string | null;
      };
      const emptyPayload: EmptyPayload = {
        curMonth: null, prevMonth: null,
        state: [], city: [], pharmacy: [], maxValue: 0, estimated: false,
        appliedIngredient: null, filterIgnored: null,
      };
      if (!allMonths.length) return emptyPayload;
      const sorted = [...allMonths.map(m => m.units)].sort((a, b) => a - b);
      const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
      const threshold = median * 0.6;
      const fullMonths = allMonths.filter(m => m.units >= threshold).map(m => m.ym).sort().reverse();
      const curMonth = fullMonths[0] ?? null;
      const prevMonth = fullMonths[1] ?? null;
      if (!curMonth) return { ...emptyPayload, curMonth, prevMonth };

      const stateFilter = input.state ? sql` AND state = ${input.state}` : sql``;
      const stateFilterS = input.state ? sql` AND s.state = ${input.state}` : sql``;

      async function runAggregates(ingredient: string | undefined) {
        const ingFilterState = ingredient
          ? sql` AND "activeIngredient" ILIKE ${"%" + ingredient.toUpperCase() + "%"}`
          : sql``;
        const ingFilterCity = ingredient
          ? sql` AND s."activeIngredient" ILIKE ${"%" + ingredient.toUpperCase() + "%"}`
          : sql``;
        const stateR = await db.execute(sql`
          SELECT state,
                 sum(CASE WHEN "yearMonth" = ${curMonth} THEN "totalUnits" ELSE 0 END)::int AS cur,
                 sum(CASE WHEN "yearMonth" = ${prevMonth ?? ""} THEN "totalUnits" ELSE 0 END)::int AS prev
          FROM "sngpcData"
          WHERE "yearMonth" IN (${curMonth}, ${prevMonth ?? curMonth})${stateFilter}${ingFilterState}
          GROUP BY state
          HAVING sum(CASE WHEN "yearMonth" = ${curMonth} THEN "totalUnits" ELSE 0 END) > 0
        `);
        const cityR = await db.execute(sql`
          SELECT s."cityIbge", s.state,
                 sum(CASE WHEN s."yearMonth" = ${curMonth} THEN s."totalUnits" ELSE 0 END)::int AS cur,
                 sum(CASE WHEN s."yearMonth" = ${prevMonth ?? ""} THEN s."totalUnits" ELSE 0 END)::int AS prev,
                 m.name AS city_name, m.population, m.lat, m.lng
          FROM "sngpcData" s
          LEFT JOIN municipalities m ON m."ibgeCode" = s."cityIbge"
          WHERE s."yearMonth" IN (${curMonth}, ${prevMonth ?? curMonth})${stateFilterS}${ingFilterCity}
          GROUP BY s."cityIbge", s.state, m.name, m.population, m.lat, m.lng
          HAVING sum(CASE WHEN s."yearMonth" = ${curMonth} THEN s."totalUnits" ELSE 0 END) > 0
        `);
        return { stateR, cityR };
      }

      let { stateR: stateRows, cityR: cityRows } = await runAggregates(input.activeIngredient);
      let appliedIngredient: string | null = input.activeIngredient ?? null;
      let filterIgnored: string | null = null;

      // Fallback: se o filtro não casou com nada, re-executa sem filtro para
      // garantir que o mapa nunca fique vazio quando há dados no banco.
      if (
        input.activeIngredient
        && stateRows.rows.length === 0
        && cityRows.rows.length === 0
      ) {
        const retry = await runAggregates(undefined);
        stateRows = retry.stateR;
        cityRows = retry.cityR;
        filterIgnored = input.activeIngredient;
        appliedIngredient = null;
      }

      // População por estado (soma dos municípios).
      const statePopRows = await db.execute(sql`
        SELECT state, sum(population)::bigint AS pop,
               avg(lat)::float AS lat, avg(lng)::float AS lng
        FROM municipalities WHERE population IS NOT NULL GROUP BY state
      `);
      const statePop = new Map<string, { pop: number; lat: number | null; lng: number | null }>();
      for (const r of statePopRows.rows as { state: string; pop: string; lat: number | null; lng: number | null }[]) {
        statePop.set(r.state, { pop: Number(r.pop), lat: r.lat, lng: r.lng });
      }

      const pct = (cur: number, prev: number) => {
        if (!prevMonth) return null;
        if (prev === 0) return cur > 0 ? 100 : 0;
        return ((cur - prev) / prev) * 100;
      };

      const p95 = (vals: number[]) => {
        if (!vals.length) return 1;
        const s = [...vals].sort((a, b) => a - b);
        return s[Math.max(0, Math.floor(s.length * 0.95) - 1)] || 1;
      };

      type RegionRow = {
        id: string; label: string; state: string; cityIbge?: string;
        value: number; population: number | null; lat: number | null; lng: number | null;
        prevValue: number | null; pctChange: number | null; _rate: number;
      };

      const stateItems: RegionRow[] = (stateRows.rows as { state: string; cur: number; prev: number }[]).map(r => {
        const pop = statePop.get(r.state);
        const rate = pop && pop.pop > 0 ? (r.cur / pop.pop) * 1000 : 0;
        const prevValue = prevMonth ? r.prev : null;
        return {
          id: r.state,
          label: r.state,
          state: r.state,
          value: r.cur,
          population: pop?.pop ?? null,
          lat: pop?.lat ?? null,
          lng: pop?.lng ?? null,
          prevValue,
          pctChange: prevValue != null ? pct(r.cur, prevValue) : null,
          _rate: rate,
        };
      });

      const cityItems: RegionRow[] = (cityRows.rows as {
        cityIbge: string; state: string; cur: number; prev: number;
        city_name: string | null; population: number | null; lat: number | null; lng: number | null;
      }[]).map(r => {
        const rate = r.population && r.population > 0 ? (r.cur / r.population) * 1000 : 0;
        const prevValue = prevMonth ? r.prev : null;
        return {
          id: r.cityIbge,
          label: r.city_name ?? r.cityIbge,
          state: r.state,
          cityIbge: r.cityIbge,
          value: r.cur,
          population: r.population,
          lat: r.lat,
          lng: r.lng,
          prevValue,
          pctChange: prevValue != null ? pct(r.cur, prevValue) : null,
          _rate: rate,
        };
      });

      // Score composto normalizado dentro de cada camada.
      function enrichWithScore(items: RegionRow[]) {
        const volP95 = p95(items.map(r => r.value));
        const growthP95 = p95(items.map(r => Math.max(0, r.pctChange ?? 0)));
        const rateP95 = p95(items.map(r => r._rate));
        return items.map(r => {
          const vNorm = Math.min(1, r.value / (volP95 || 1));
          const gNorm = Math.min(1, Math.max(0, r.pctChange ?? 0) / (growthP95 || 1));
          const pNorm = Math.min(1, r._rate / (rateP95 || 1));
          const score = Math.round((0.5 * vNorm + 0.3 * gNorm + 0.2 * pNorm) * 100);
          return {
            id: r.id,
            label: r.label,
            state: r.state,
            cityIbge: r.cityIbge,
            value: r.value,
            population: r.population,
            lat: r.lat,
            lng: r.lng,
            prevValue: r.prevValue,
            pctChange: r.pctChange,
            score,
          };
        });
      }

      const state = enrichWithScore(stateItems);
      const city = enrichWithScore(cityItems);
      const maxValue = Math.max(
        ...state.map(r => r.value),
        ...city.map(r => r.value),
        1,
      );

      // Rateio por drogaria (opcional). Aplica o mesmo algoritmo do mapa por
      // medicamento (porte da rede + densidade do bairro), mas sobre o total
      // somado de todos os princípios ativos ou do filtro ativo.
      // ATENÇÃO: é uma aproximação mais grosseira do que no modo por produto,
      // porque diferentes drogarias/redes especializam em classes diferentes.
      let pharmacyPoints: Awaited<ReturnType<typeof distributeByPharmacies>>["points"] = [];
      let estimated = false;
      if (input.includePharmacy && city.length > 0) {
        const cityTotalsMap = new Map(city.map(c => [c.id, c.value]));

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

        const dist = distributeByPharmacies(cityTotalsMap, pharmRows, "pharmacy");
        pharmacyPoints = dist.points;
        estimated = dist.estimated;
      }

      return {
        curMonth,
        prevMonth,
        state,
        city,
        pharmacy: pharmacyPoints,
        maxValue,
        estimated,
        appliedIngredient,
        filterIgnored,
      };
    }),

  /**
   * Lista de meses disponíveis no SNGPC + flag de import parcial.
   * Um mês é marcado como parcial quando seu volume total é menor que 60% da
   * mediana — isso identifica imports interrompidos sem precisar de metadado extra.
   */
  availableMonths: authenticatedProcedure.query(async () => {
    const db = getPgDb();
    const rows = await db.execute(sql`
      SELECT "yearMonth", sum("totalUnits")::bigint AS units
      FROM "sngpcData"
      GROUP BY "yearMonth"
      ORDER BY "yearMonth" ASC
    `);
    const items = (rows.rows as { yearMonth: string; units: string }[]).map(r => ({
      yearMonth: r.yearMonth,
      units: Number(r.units),
    }));
    if (!items.length) return [];
    const sortedUnits = [...items.map(i => i.units)].sort((a, b) => a - b);
    const median = sortedUnits[Math.floor(sortedUnits.length / 2)] ?? 0;
    const threshold = median * 0.6;
    return items.map(i => ({
      yearMonth: i.yearMonth,
      units: i.units,
      partial: i.units < threshold,
    }));
  }),

  /**
   * Prioridade de produção: ranqueia (princípio ativo × região) por um score
   * composto para orientar a indústria sobre ONDE produzir/enviar e QUANTO.
   *
   * Score (0–100) = 50% volume + 30% crescimento MoM + 20% penetração por habitante,
   * cada componente normalizado pelo P95 dentro do recorte retornado.
   *
   * Projeção de produção sugerida = max(média móvel 3M, mês atual × fator de tendência).
   * É baseada em sell-out SNGPC (dispensação), não em estoque nem sell-in.
   * Pula meses parciais automaticamente (<60% da mediana de volume).
   */
  productionPriority: authenticatedProcedure
    .input(
      z.object({
        granularity: z.enum(["state", "city"]).default("state"),
        state: z.string().length(2).optional(),
        activeIngredient: z.string().min(2).optional(),
        limit: z.number().min(5).max(500).default(50),
      }),
    )
    .query(async ({ input }) => {
      const db = getPgDb();

      // 1. Detectar meses cheios (volume ≥ 60% da mediana).
      const monthRows = await db.execute(sql`
        SELECT "yearMonth", sum("totalUnits")::bigint AS units
        FROM "sngpcData"
        GROUP BY "yearMonth"
        ORDER BY "yearMonth" DESC
      `);
      type MonthRow = { yearMonth: string; units: string };
      const months = (monthRows.rows as MonthRow[]).map(r => ({
        ym: r.yearMonth,
        units: Number(r.units),
      }));
      if (months.length < 1) {
        return { found: false as const, message: "Sem dados SNGPC importados." };
      }
      const sorted = [...months].map(m => m.units).sort((a, b) => a - b);
      const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
      const threshold = median * 0.6;
      const fullMonths = months.filter(m => m.units >= threshold).map(m => m.ym).sort().reverse();
      if (fullMonths.length < 1) {
        return { found: false as const, message: "Nenhum mês cheio disponível." };
      }

      const curMonth = fullMonths[0];
      const prevMonth = fullMonths[1] ?? null;
      const last3 = fullMonths.slice(0, 3);

      // 2. Agregar volume por (região, princípio ativo) nos 3 meses usados.
      // Monta o IN com placeholders individuais — ANY() com array de JS pela sql-tag
      // do Drizzle manda text, e o Postgres rejeita "= ANY($1)" sem cast de array.
      const monthsIn = sql.join(last3.map(ym => sql`${ym}`), sql`, `);
      const cond = [
        sql`"yearMonth" IN (${monthsIn})`,
        input.state ? sql`state = ${input.state}` : sql`true`,
        input.activeIngredient
          ? sql`"activeIngredient" ILIKE ${"%" + input.activeIngredient.toUpperCase() + "%"}`
          : sql`true`,
      ];

      const groupCols =
        input.granularity === "state"
          ? sql`state, "activeIngredient"`
          : sql`"cityIbge", state, "activeIngredient"`;

      const selCols =
        input.granularity === "state"
          ? sql`state AS region_key, NULL::text AS city_ibge, state AS state, "activeIngredient"`
          : sql`"cityIbge" AS region_key, "cityIbge" AS city_ibge, state AS state, "activeIngredient"`;

      const aggQuery = sql`
        SELECT ${selCols},
               sum(CASE WHEN "yearMonth" = ${curMonth} THEN "totalUnits" ELSE 0 END)::int AS cur_units,
               sum(CASE WHEN "yearMonth" = ${prevMonth ?? ""} THEN "totalUnits" ELSE 0 END)::int AS prev_units,
               sum("totalUnits")::int AS sum3m,
               count(DISTINCT "yearMonth")::int AS months_present
        FROM "sngpcData"
        WHERE ${sql.join(cond, sql` AND `)}
        GROUP BY ${groupCols}
        HAVING sum(CASE WHEN "yearMonth" = ${curMonth} THEN "totalUnits" ELSE 0 END) > 0
      `;
      const aggRows = await db.execute(aggQuery);
      type AggRow = {
        region_key: string;
        city_ibge: string | null;
        state: string;
        activeIngredient: string;
        cur_units: number;
        prev_units: number;
        sum3m: number;
        months_present: number;
      };
      const rows = aggRows.rows as AggRow[];
      if (!rows.length) {
        return {
          found: true as const,
          curMonth,
          prevMonth,
          baseMonths: last3,
          items: [],
          totalCandidates: 0,
          message: "Sem dados para esse recorte.",
        };
      }

      // 3. Para granularidade city, buscar nome e população.
      const cityMap = new Map<string, { name: string | null; population: number | null }>();
      if (input.granularity === "city") {
        const ids = [...new Set(rows.map(r => r.region_key))];
        if (ids.length > 0) {
          const munRows = await db
            .select({ ibgeCode: municipalities.ibgeCode, name: municipalities.name, population: municipalities.population })
            .from(municipalities)
            .where(inArray(municipalities.ibgeCode, ids));
          for (const m of munRows) cityMap.set(m.ibgeCode, { name: m.name, population: m.population ?? null });
        }
      }

      // 4. População por estado (estimativa via soma dos municípios).
      const statePopMap = new Map<string, number>();
      if (input.granularity === "state") {
        const stRows = await db.execute(sql`
          SELECT state, sum(population)::bigint AS pop
          FROM municipalities
          WHERE population IS NOT NULL
          GROUP BY state
        `);
        for (const r of stRows.rows as { state: string; pop: string }[]) {
          statePopMap.set(r.state, Number(r.pop));
        }
      }

      // 5. Computar métricas por linha.
      const enriched = rows.map(r => {
        // Base pequena (< MIN_MOM_BASE un. no mês anterior) gera % sem sentido (+30.000%):
        // momPct fica null ("novo") e não entra no componente de crescimento do score.
        const momPct: number | null =
          r.prev_units >= MIN_MOM_BASE
            ? ((r.cur_units - r.prev_units) / r.prev_units) * 100
            : null;
        const avg3m = r.months_present > 0 ? r.sum3m / r.months_present : r.cur_units;
        const pop =
          input.granularity === "city"
            ? (cityMap.get(r.region_key)?.population ?? null)
            : (statePopMap.get(r.state) ?? null);
        const ratePerThousandVal =
          pop && pop > 0 ? (r.cur_units / pop) * 1000 : null;
        const regionLabel =
          input.granularity === "city"
            ? (cityMap.get(r.region_key)?.name ?? r.region_key)
            : r.state;

        // Projeção para o próximo mês: baseline = média 3M, ajusta pelo sinal recente.
        // Se MoM está positivo e consistente, usa o valor atual; se caindo, usa a média.
        // Teto em 1.5× cur para evitar extrapolação agressiva.
        const trendFactor = Math.max(0.6, Math.min(1.5, 1 + (momPct ?? 0) / 200));
        const projected = Math.max(avg3m, r.cur_units * trendFactor);

        return {
          regionKey: r.region_key,
          regionLabel,
          state: r.state,
          cityIbge: r.city_ibge,
          activeIngredient: r.activeIngredient,
          curUnits: r.cur_units,
          prevUnits: r.prev_units,
          avg3m: Math.round(avg3m),
          momPct: momPct != null ? Number(momPct.toFixed(1)) : null,
          population: pop,
          ratePerThousand: ratePerThousandVal != null ? Number(ratePerThousandVal.toFixed(2)) : null,
          projectedNextMonth: Math.round(projected),
          score: 0, // preenchido abaixo
        };
      });

      // 6. Normalizar por P95 do dataset retornado e compor score.
      const p95 = (vals: number[]): number => {
        if (!vals.length) return 1;
        const s = [...vals].sort((a, b) => a - b);
        return s[Math.max(0, Math.floor(s.length * 0.95) - 1)] || 1;
      };
      const volP95 = p95(enriched.map(r => r.curUnits));
      const growthVals = enriched.map(r => Math.max(0, r.momPct ?? 0)); // crescimento conta, queda não
      const growthP95 = p95(growthVals.length ? growthVals : [1]);
      const rateVals = enriched.map(r => r.ratePerThousand ?? 0);
      const rateP95 = p95(rateVals);

      for (const r of enriched) {
        const vNorm = Math.min(1, r.curUnits / (volP95 || 1));
        const gNorm = Math.min(1, Math.max(0, r.momPct ?? 0) / (growthP95 || 1));
        const pNorm = Math.min(1, (r.ratePerThousand ?? 0) / (rateP95 || 1));
        r.score = Math.round((0.5 * vNorm + 0.3 * gNorm + 0.2 * pNorm) * 100);
      }

      enriched.sort((a, b) => b.score - a.score);
      return {
        found: true as const,
        curMonth,
        prevMonth,
        baseMonths: last3,
        items: enriched.slice(0, input.limit),
        totalCandidates: enriched.length,
        message: null as string | null,
      };
    }),
});