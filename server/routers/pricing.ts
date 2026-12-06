import { z } from "zod";
import { and, asc, desc, eq, ilike, isNotNull, sql, sum } from "drizzle-orm";
import { authenticatedProcedure, router } from "../_core/trpc";
import { medications, sngpcData } from "../../drizzle-pg/schema";
import { getPgDb } from "../db-pg";
import { medicationSearchWhere } from "../medicationSearch";

function primaryIngredientToken(activeIngredient: string): string {
  return activeIngredient
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toUpperCase()
    .replace(/^CLORIDRATO\s+DE\s+/i, "")
    .replace(/^CLORIDRATO\s+/i, "")
    .trim()
    .split(/\s+/)[0] ?? activeIngredient;
}

export const pricingRouter = router({
  /**
   * Comparativo de preços CMED para uma molécula:
   * todos os fabricantes, PMC mín/máx/médio, dispersão.
   */
  competitorPricing: authenticatedProcedure
    .input(
      z.object({
        search: z.string().min(2),
        /** Dose para filtrar (ex: "50 MG") — opcional */
        dose: z.string().optional(),
      }),
    )
    .query(async ({ input }) => {
      const db = getPgDb();
      const searchWhere = medicationSearchWhere(input.search.trim());
      if (!searchWhere) {
        return { found: false as const, message: "Medicamento não encontrado." };
      }

      // Busca o princípio ativo canônico do primeiro match
      const [pivot] = await db
        .select({ activeIngredient: medications.activeIngredient, name: medications.name })
        .from(medications)
        .where(searchWhere)
        .orderBy(medications.name)
        .limit(1);

      if (!pivot) return { found: false as const, message: "Medicamento não encontrado." };

      const pattern = `%${pivot.activeIngredient}%`;

      // Todos os produtos com esse princípio ativo que têm preço
      const rows = await db
        .select({
          id: medications.id,
          name: medications.name,
          manufacturer: medications.manufacturer,
          presentation: medications.presentation,
          cmedPmc: medications.cmedPmc,
          pfSemImpostos: medications.pfSemImpostos,
          pmcSemImpostos: medications.pmcSemImpostos,
          tarja: medications.tarja,
          regimenPreco: medications.regimenPreco,
          isControlled: medications.isControlled,
        })
        .from(medications)
        .where(
          and(
            ilike(medications.activeIngredient, pattern),
            isNotNull(medications.cmedPmc),
            input.dose
              ? ilike(medications.presentation, `%${input.dose}%`)
              : undefined,
          ),
        )
        .orderBy(asc(medications.cmedPmc));

      if (rows.length === 0) {
        return {
          found: true as const,
          activeIngredient: pivot.activeIngredient,
          products: [],
          summary: null,
          message: "Nenhum produto com preço CMED encontrado para este princípio ativo.",
        };
      }

      // Agrupar por fabricante — pegar o menor PMC de cada fab
      const byManuf = new Map<string, {
        manufacturer: string;
        minPmc: number;
        maxPmc: number;
        products: typeof rows;
      }>();
      for (const r of rows) {
        const pmc = Number(r.cmedPmc ?? 0);
        if (!pmc) continue;
        const cur = byManuf.get(r.manufacturer) ?? {
          manufacturer: r.manufacturer,
          minPmc: pmc,
          maxPmc: pmc,
          products: [],
        };
        cur.minPmc = Math.min(cur.minPmc, pmc);
        cur.maxPmc = Math.max(cur.maxPmc, pmc);
        cur.products.push(r);
        byManuf.set(r.manufacturer, cur);
      }

      const pmcValues = rows.map((r) => Number(r.cmedPmc ?? 0)).filter((v) => v > 0);
      const minPmc = Math.min(...pmcValues);
      const maxPmc = Math.max(...pmcValues);
      const avgPmc = pmcValues.reduce((s, v) => s + v, 0) / pmcValues.length;
      const dispersion = maxPmc > 0 ? ((maxPmc - minPmc) / minPmc) * 100 : 0;

      // Volume SNGPC para identificar market share
      const token = primaryIngredientToken(pivot.activeIngredient);
      const [sngpc] = await db
        .select({
          totalUnits: sum(sngpcData.totalUnits),
          latestMonth: sql<string>`max("yearMonth")`,
        })
        .from(sngpcData)
        .where(ilike(sngpcData.activeIngredient, `%${token}%`));

      return {
        found: true as const,
        activeIngredient: pivot.activeIngredient,
        products: rows.map((r) => ({
          id: r.id,
          name: r.name,
          manufacturer: r.manufacturer,
          presentation: r.presentation,
          cmedPmc: Number(r.cmedPmc),
          pfSemImpostos: r.pfSemImpostos != null ? Number(r.pfSemImpostos) : null,
          pmcSemImpostos: r.pmcSemImpostos != null ? Number(r.pmcSemImpostos) : null,
          tarja: r.tarja,
          regimenPreco: r.regimenPreco,
          isControlled: r.isControlled,
        })),
        byManufacturer: [...byManuf.values()].sort((a, b) => a.minPmc - b.minPmc),
        summary: {
          minPmc,
          maxPmc,
          avgPmc,
          dispersionPct: Math.round(dispersion * 10) / 10,
          productCount: rows.length,
          manufacturerCount: byManuf.size,
          sngpcUnits: sngpc?.totalUnits != null ? Number(sngpc.totalUnits) : null,
          sngpcLatestMonth: sngpc?.latestMonth ?? null,
        },
      };
    }),

  /**
   * Top moléculass com maior dispersão de preço (oportunidade de captura de mercado).
   */
  topDispersion: authenticatedProcedure
    .input(z.object({ limit: z.number().min(1).max(50).default(20) }))
    .query(async ({ input }) => {
      const db = getPgDb();
      const rows = await db.execute(sql`
        SELECT
          "activeIngredient",
          COUNT(*) AS product_count,
          COUNT(DISTINCT manufacturer) AS manufacturer_count,
          MIN("cmedPmc"::numeric) AS min_pmc,
          MAX("cmedPmc"::numeric) AS max_pmc,
          AVG("cmedPmc"::numeric) AS avg_pmc,
          ROUND(((MAX("cmedPmc"::numeric) - MIN("cmedPmc"::numeric)) / NULLIF(MIN("cmedPmc"::numeric), 0)) * 100, 1) AS dispersion_pct
        FROM medications
        WHERE "cmedPmc" IS NOT NULL AND "cmedPmc" > 0
        GROUP BY "activeIngredient"
        HAVING COUNT(DISTINCT manufacturer) >= 2
        ORDER BY dispersion_pct DESC
        LIMIT ${input.limit}
      `);

      return (rows.rows as Array<{
        activeIngredient: string;
        product_count: number;
        manufacturer_count: number;
        min_pmc: string;
        max_pmc: string;
        avg_pmc: string;
        dispersion_pct: string;
      }>).map((r) => ({
        activeIngredient: r.activeIngredient,
        productCount: Number(r.product_count),
        manufacturerCount: Number(r.manufacturer_count),
        minPmc: parseFloat(r.min_pmc),
        maxPmc: parseFloat(r.max_pmc),
        avgPmc: parseFloat(r.avg_pmc),
        dispersionPct: parseFloat(r.dispersion_pct),
      }));
    }),

  /**
   * Exporta CSV dos dados SNGPC para um medicamento (download).
   * Retorna linhas prontas para CSV (string).
   */
  exportCsv: authenticatedProcedure
    .input(
      z.object({
        search: z.string().min(2),
        yearMonth: z.string().regex(/^\d{6}$/).optional(),
        state: z.string().length(2).optional(),
      }),
    )
    .query(async ({ input }) => {
      const db = getPgDb();
      const searchWhere = medicationSearchWhere(input.search.trim());
      if (!searchWhere) return { found: false as const, csv: "" };

      const [med] = await db
        .select({ activeIngredient: medications.activeIngredient, name: medications.name })
        .from(medications)
        .where(searchWhere)
        .limit(1);

      if (!med) return { found: false as const, csv: "" };

      const token = primaryIngredientToken(med.activeIngredient);
      const pattern = `%${token}%`;

      const filters = [ilike(sngpcData.activeIngredient, pattern)];
      if (input.yearMonth) filters.push(eq(sngpcData.yearMonth, input.yearMonth));
      if (input.state) filters.push(eq(sngpcData.state, input.state));

      const rows = await db
        .select({
          yearMonth: sngpcData.yearMonth,
          cityIbge: sngpcData.cityIbge,
          state: sngpcData.state,
          activeIngredient: sngpcData.activeIngredient,
          totalUnits: sngpcData.totalUnits,
        })
        .from(sngpcData)
        .where(and(...filters))
        .orderBy(asc(sngpcData.yearMonth), asc(sngpcData.state), asc(sngpcData.cityIbge));

      const header = "yearMonth,cityIbge,state,activeIngredient,totalUnits";
      const lines = rows.map((r) =>
        `${r.yearMonth},${r.cityIbge},${r.state},"${(r.activeIngredient ?? "").replace(/"/g, '""')}",${r.totalUnits}`,
      );

      return {
        found: true as const,
        medicationName: med.name,
        activeIngredient: med.activeIngredient,
        rowCount: rows.length,
        csv: [header, ...lines].join("\n"),
      };
    }),

  /**
   * Ranking de fabricantes por volume SNGPC de um princípio ativo.
   */
  manufacturerShare: authenticatedProcedure
    .input(
      z.object({
        search: z.string().min(2),
        yearMonth: z.string().regex(/^\d{6}$/).optional(),
      }),
    )
    .query(async ({ input }) => {
      const db = getPgDb();
      const searchWhere = medicationSearchWhere(input.search.trim());
      if (!searchWhere) return { found: false as const, shares: [] };

      const [med] = await db
        .select({ activeIngredient: medications.activeIngredient, name: medications.name })
        .from(medications)
        .where(searchWhere)
        .limit(1);

      if (!med) return { found: false as const, shares: [] };

      const token = primaryIngredientToken(med.activeIngredient);
      const filters = [ilike(sngpcData.activeIngredient, `%${token}%`)];
      if (input.yearMonth) filters.push(eq(sngpcData.yearMonth, input.yearMonth));

      // Volume SNGPC por fabricante (via JOIN com medications)
      const rows = await db.execute(sql`
        SELECT
          m.manufacturer,
          SUM(s."totalUnits")::bigint AS units,
          COUNT(DISTINCT s."cityIbge") AS cities
        FROM "sngpcData" s
        JOIN medications m
          ON m."activeIngredient" ILIKE ${'%' + token + '%'}
          AND s."activeIngredient" ILIKE ${'%' + token + '%'}
        WHERE s."activeIngredient" ILIKE ${'%' + token + '%'}
          ${input.yearMonth ? sql`AND s."yearMonth" = ${input.yearMonth}` : sql``}
        GROUP BY m.manufacturer
        ORDER BY units DESC
        LIMIT 20
      `);

      const shares = (rows.rows as Array<{ manufacturer: string; units: string; cities: string }>);
      const totalUnits = shares.reduce((s, r) => s + Number(r.units), 0);

      return {
        found: true as const,
        medicationName: med.name,
        activeIngredient: med.activeIngredient,
        totalUnits,
        shares: shares.map((r) => ({
          manufacturer: r.manufacturer,
          units: Number(r.units),
          cities: Number(r.cities),
          sharePct: totalUnits > 0 ? Math.round((Number(r.units) / totalUnits) * 1000) / 10 : 0,
        })),
      };
    }),

  /**
   * Top princípios ativos em crescimento (mês atual vs anterior).
   * Retorna ingredientes com maior variação MoM positiva e negativa.
   */
  topMovers: authenticatedProcedure
    .input(z.object({ limit: z.number().min(1).max(30).default(15) }))
    .query(async ({ input }) => {
      const db = getPgDb();

      const months = await db.execute(sql`
        SELECT DISTINCT "yearMonth" FROM "sngpcData"
        ORDER BY "yearMonth" DESC LIMIT 2
      `);

      const monthRows = months.rows as Array<{ yearMonth: string }>;
      if (monthRows.length < 2) {
        return { currentMonth: null, prevMonth: null, gainers: [], losers: [] };
      }

      const [currentMonth, prevMonth] = [monthRows[0]!.yearMonth, monthRows[1]!.yearMonth];

      const rows = await db.execute(sql`
        WITH current_m AS (
          SELECT "activeIngredient", SUM("totalUnits")::bigint AS units
          FROM "sngpcData" WHERE "yearMonth" = ${currentMonth}
          GROUP BY "activeIngredient"
        ),
        prev_m AS (
          SELECT "activeIngredient", SUM("totalUnits")::bigint AS units
          FROM "sngpcData" WHERE "yearMonth" = ${prevMonth}
          GROUP BY "activeIngredient"
        )
        SELECT
          c."activeIngredient",
          c.units AS current_units,
          p.units AS prev_units,
          ROUND(((c.units::numeric - p.units::numeric) / NULLIF(p.units::numeric, 0)) * 100, 1) AS mom_pct
        FROM current_m c
        JOIN prev_m p ON p."activeIngredient" = c."activeIngredient"
        WHERE p.units >= 500 AND c.units >= 500
        ORDER BY mom_pct DESC
      `);

      type MoverRow = { activeIngredient: string; current_units: string; prev_units: string; mom_pct: string };
      const all = (rows.rows as MoverRow[]).map((r) => ({
        activeIngredient: r.activeIngredient,
        currentUnits: Number(r.current_units),
        prevUnits: Number(r.prev_units),
        momPct: parseFloat(r.mom_pct),
      }));

      return {
        currentMonth,
        prevMonth,
        gainers: all.filter((r) => r.momPct > 0).slice(0, input.limit),
        losers: all.filter((r) => r.momPct < 0).reverse().slice(0, input.limit),
      };
    }),

  /**
   * Gera resumo executivo de inteligência para um princípio ativo.
   * Combina preços CMED + volume SNGPC + share por estado + share por fabricante.
   */
  intelligenceReport: authenticatedProcedure
    .input(z.object({ search: z.string().min(2) }))
    .query(async ({ input }) => {
      const db = getPgDb();
      const searchWhere = medicationSearchWhere(input.search.trim());
      if (!searchWhere) return { found: false as const };

      const [med] = await db
        .select({ activeIngredient: medications.activeIngredient, name: medications.name })
        .from(medications)
        .where(searchWhere)
        .limit(1);

      if (!med) return { found: false as const };

      const token = primaryIngredientToken(med.activeIngredient);

      const [priceRows, sngpcTrend, stateRows, fabRows] = await Promise.all([
        // Preços CMED
        db.execute(sql`
          SELECT
            COUNT(*)::int AS product_count,
            COUNT(DISTINCT manufacturer)::int AS manufacturer_count,
            MIN("cmedPmc"::numeric) AS min_pmc,
            MAX("cmedPmc"::numeric) AS max_pmc,
            AVG("cmedPmc"::numeric) AS avg_pmc,
            ROUND(((MAX("cmedPmc"::numeric) - MIN("cmedPmc"::numeric)) / NULLIF(MIN("cmedPmc"::numeric), 0)) * 100, 1) AS dispersion_pct
          FROM medications
          WHERE "activeIngredient" ILIKE ${`%${med.activeIngredient}%`}
            AND "cmedPmc" IS NOT NULL AND "cmedPmc" > 0
        `),
        // Volume SNGPC últimos 3 meses
        db.execute(sql`
          SELECT "yearMonth", SUM("totalUnits")::bigint AS units
          FROM "sngpcData"
          WHERE "activeIngredient" ILIKE ${'%' + token + '%'}
            AND "yearMonth" >= (
              SELECT "yearMonth" FROM (
                SELECT DISTINCT "yearMonth" FROM "sngpcData" ORDER BY "yearMonth" DESC LIMIT 3
              ) sub ORDER BY "yearMonth" ASC LIMIT 1
            )
          GROUP BY "yearMonth"
          ORDER BY "yearMonth" ASC
        `),
        // Top 5 estados
        db.execute(sql`
          SELECT state, SUM("totalUnits")::bigint AS units
          FROM "sngpcData"
          WHERE "activeIngredient" ILIKE ${'%' + token + '%'}
            AND "yearMonth" = (SELECT MAX("yearMonth") FROM "sngpcData" WHERE "activeIngredient" ILIKE ${'%' + token + '%'})
          GROUP BY state ORDER BY units DESC LIMIT 5
        `),
        // Top 5 fabricantes por volume SNGPC
        db.execute(sql`
          SELECT m.manufacturer, SUM(s."totalUnits")::bigint AS units
          FROM "sngpcData" s
          JOIN medications m ON m."activeIngredient" ILIKE ${'%' + token + '%'}
          WHERE s."activeIngredient" ILIKE ${'%' + token + '%'}
          GROUP BY m.manufacturer ORDER BY units DESC LIMIT 5
        `),
      ]);

      type PriceRow = { product_count: number; manufacturer_count: number; min_pmc: string; max_pmc: string; avg_pmc: string; dispersion_pct: string };
      type TrendRow = { yearMonth: string; units: string };
      type StateRow = { state: string; units: string };
      type FabRow = { manufacturer: string; units: string };

      const price = (priceRows.rows[0] as PriceRow | undefined);
      const trend = (sngpcTrend.rows as TrendRow[]).map((r) => ({ yearMonth: r.yearMonth, units: Number(r.units) }));
      const states = (stateRows.rows as StateRow[]).map((r) => ({ state: r.state, units: Number(r.units) }));
      const fabs = (fabRows.rows as FabRow[]).map((r) => ({ manufacturer: r.manufacturer, units: Number(r.units) }));

      const totalUnits = trend.reduce((s, r) => s + r.units, 0);
      const latestMonth = trend[trend.length - 1];
      const prevMonth = trend[trend.length - 2];
      const momPct = latestMonth && prevMonth && prevMonth.units > 0
        ? ((latestMonth.units / prevMonth.units - 1) * 100).toFixed(1)
        : null;

      return {
        found: true as const,
        activeIngredient: med.activeIngredient,
        generatedAt: new Date().toISOString(),
        price: price ? {
          productCount: Number(price.product_count),
          manufacturerCount: Number(price.manufacturer_count),
          minPmc: parseFloat(price.min_pmc),
          maxPmc: parseFloat(price.max_pmc),
          avgPmc: parseFloat(price.avg_pmc),
          dispersionPct: parseFloat(price.dispersion_pct),
        } : null,
        sngpc: {
          trend,
          totalUnits,
          latestMonth: latestMonth?.yearMonth ?? null,
          momPct: momPct ? parseFloat(momPct) : null,
        },
        states,
        manufacturers: fabs,
      };
    }),

  /**
   * Volume SNGPC por estado para um princípio ativo (top N estados).
   */
  stateBreakdown: authenticatedProcedure
    .input(
      z.object({
        search: z.string().min(2),
        yearMonth: z.string().regex(/^\d{6}$/).optional(),
        limit: z.number().min(1).max(30).default(15),
      }),
    )
    .query(async ({ input }) => {
      const db = getPgDb();
      const searchWhere = medicationSearchWhere(input.search.trim());
      if (!searchWhere) return { found: false as const, states: [] };

      const [med] = await db
        .select({ activeIngredient: medications.activeIngredient, name: medications.name })
        .from(medications)
        .where(searchWhere)
        .limit(1);

      if (!med) return { found: false as const, states: [] };

      const token = primaryIngredientToken(med.activeIngredient);

      const rows = await db.execute(sql`
        WITH latest AS (
          SELECT COALESCE(${input.yearMonth ?? null}, MAX("yearMonth")) AS ym
          FROM "sngpcData"
          WHERE "activeIngredient" ILIKE ${'%' + token + '%'}
        ),
        cur AS (
          SELECT state, SUM("totalUnits")::bigint AS units
          FROM "sngpcData", latest
          WHERE "activeIngredient" ILIKE ${'%' + token + '%'} AND "yearMonth" = ym
          GROUP BY state
        ),
        prev AS (
          SELECT state, SUM("totalUnits")::bigint AS prev_units
          FROM "sngpcData", latest
          WHERE "activeIngredient" ILIKE ${'%' + token + '%'}
            AND "yearMonth" = (
              SELECT MAX("yearMonth") FROM "sngpcData"
              WHERE "yearMonth" < ym
                AND "activeIngredient" ILIKE ${'%' + token + '%'}
            )
          GROUP BY state
        )
        SELECT
          cur.state,
          cur.units,
          prev.prev_units,
          ROUND(((cur.units::numeric - COALESCE(prev.prev_units,0)) / NULLIF(prev.prev_units::numeric, 0)) * 100, 1) AS mom_pct
        FROM cur
        LEFT JOIN prev ON prev.state = cur.state
        ORDER BY cur.units DESC
        LIMIT ${input.limit}
      `);

      type StateRow = { state: string; units: string; prev_units: string | null; mom_pct: string | null };
      return {
        found: true as const,
        activeIngredient: med.activeIngredient,
        states: (rows.rows as StateRow[]).map((r) => ({
          state: r.state,
          units: Number(r.units),
          prevUnits: r.prev_units != null ? Number(r.prev_units) : null,
          momPct: r.mom_pct != null ? parseFloat(r.mom_pct) : null,
        })),
      };
    }),

  /**
   * Série temporal de volume SNGPC para um princípio ativo.
   * Retorna agregado mensal (todos os municípios + UFs).
   */
  moleculeTrend: authenticatedProcedure
    .input(
      z.object({
        search: z.string().min(2),
        state: z.string().length(2).optional(),
      }),
    )
    .query(async ({ input }) => {
      const db = getPgDb();
      const searchWhere = medicationSearchWhere(input.search.trim());
      if (!searchWhere) return { found: false as const, trend: [] };

      const [med] = await db
        .select({ activeIngredient: medications.activeIngredient, name: medications.name })
        .from(medications)
        .where(searchWhere)
        .limit(1);

      if (!med) return { found: false as const, trend: [] };

      const token = primaryIngredientToken(med.activeIngredient);
      const filters = [ilike(sngpcData.activeIngredient, `%${token}%`)];
      if (input.state) filters.push(eq(sngpcData.state, input.state));

      const rows = await db.execute(sql`
        SELECT "yearMonth", SUM("totalUnits")::bigint AS units
        FROM "sngpcData"
        WHERE "activeIngredient" ILIKE ${'%' + token + '%'}
          ${input.state ? sql`AND state = ${input.state}` : sql``}
        GROUP BY "yearMonth"
        ORDER BY "yearMonth" ASC
      `);

      return {
        found: true as const,
        activeIngredient: med.activeIngredient,
        medicationName: med.name,
        trend: (rows.rows as Array<{ yearMonth: string; units: string }>).map((r) => ({
          yearMonth: r.yearMonth,
          units: Number(r.units),
        })),
      };
    }),
});
