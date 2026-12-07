import { count, sql } from "drizzle-orm";
import { authenticatedProcedure, router } from "../_core/trpc";
import { getPgDb } from "../db-pg";
import { getSngpcMonths } from "../sngpcMonths";
import { alerts, medications, municipalities, pharmacies, sngpcData } from "../../drizzle-pg/schema";

export const dashboardRouter = router({
  summary: authenticatedProcedure.query(async () => {
    const db = getPgDb();

    const [medCount, pharmCount, alertCount, sngpcStats, sngpcMonths] = await Promise.all([
      db.select({ total: count() }).from(medications),
      db.select({ total: count() }).from(pharmacies),
      db.select({ total: count() }).from(alerts).where(sql`acknowledged = false`),
      db.execute(sql`
        SELECT
          count(distinct "yearMonth")::int           AS months,
          max("yearMonth")                            AS latest_month,
          min("yearMonth")                            AS oldest_month,
          count(distinct "cityIbge")::int             AS municipalities_covered,
          count(distinct "activeIngredient")::int     AS active_ingredients,
          sum("totalUnits")::bigint                   AS total_units
        FROM "sngpcData"
      `),
      getSngpcMonths(db),
    ]);

    const stats = sngpcStats.rows[0] as {
      months: number;
      latest_month: string | null;
      oldest_month: string | null;
      municipalities_covered: number;
      active_ingredients: number;
      total_units: string;
    };

    return {
      totalMedications: medCount[0]!.total,
      totalPharmacies: pharmCount[0]!.total,
      activeAlerts: alertCount[0]!.total,
      lastUpdate: new Date().toISOString(),
      sngpc: {
        // Mês de referência = último mês COMPLETO (o mais recente da fonte costuma ser parcial).
        monthsCovered: sngpcMonths.full.length,
        latestMonth: sngpcMonths.full[0] ?? stats.latest_month,
        partialMonths: sngpcMonths.partial,
        oldestMonth: stats.oldest_month,
        municipalitiesCovered: stats.municipalities_covered,
        activeIngredients: stats.active_ingredients,
        totalUnits: parseInt(stats.total_units ?? "0", 10),
      },
    };
  }),

  topCategories: authenticatedProcedure.query(async () => {
    const db = getPgDb();
    const rows = await db
      .select({ category: medications.category, total: count() })
      .from(medications)
      .groupBy(medications.category)
      .orderBy(sql`count(*) DESC`)
      .limit(10);
    return rows.filter((r) => r.category);
  }),

  topManufacturers: authenticatedProcedure.query(async () => {
    const db = getPgDb();
    const rows = await db
      .select({ manufacturer: medications.manufacturer, total: count() })
      .from(medications)
      .groupBy(medications.manufacturer)
      .orderBy(sql`count(*) DESC`)
      .limit(10);
    return rows;
  }),

  /** Top princípios ativos por volume SNGPC no mês mais recente. */
  topIngredients: authenticatedProcedure.query(async () => {
    const db = getPgDb();
    const { full } = await getSngpcMonths(db);
    if (!full.length) return [];
    const rows = await db.execute(sql`
      SELECT s."activeIngredient", sum(s."totalUnits")::int AS units
      FROM "sngpcData" s
      WHERE s."yearMonth" = ${full[0]}
      GROUP BY s."activeIngredient"
      ORDER BY units DESC
      LIMIT 15
    `);
    return rows.rows as Array<{ activeIngredient: string; units: number }>;
  }),

  /** Tendência mensal total de unidades SNGPC. */
  monthlyTrend: authenticatedProcedure.query(async () => {
    const db = getPgDb();
    const rows = await db.execute(sql`
      SELECT "yearMonth",
             sum("totalUnits")::int    AS units,
             count(distinct "cityIbge")::int AS municipalities
      FROM "sngpcData"
      GROUP BY "yearMonth"
      ORDER BY "yearMonth" ASC
    `);
    // Meses parciais (ainda incompletos na fonte) ficam fora: pareceriam uma queda que não existe.
    const { partial } = await getSngpcMonths(db);
    return (rows.rows as Array<{ yearMonth: string; units: number; municipalities: number }>)
      .filter((r) => !partial.includes(r.yearMonth));
  }),

  /** Resumo de alertas por tipo/severidade. */
  alertsSummary: authenticatedProcedure.query(async () => {
    const db = getPgDb();
    const rows = await db.execute(sql`
      SELECT type, severity, count(*)::int AS cnt
      FROM alerts
      WHERE acknowledged = false
      GROUP BY type, severity
      ORDER BY
        CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
        cnt DESC
    `);
    return rows.rows as Array<{ type: string; severity: string; cnt: number }>;
  }),

  /** Top estados com maior variação de demanda. */
  topStates: authenticatedProcedure.query(async () => {
    const db = getPgDb();
    const { full } = await getSngpcMonths(db);
    if (!full.length) return [];
    const cur = full[0]!;
    const prev = full[1] ?? cur;
    const rows = await db.execute(sql`
      WITH current AS (
        SELECT state, sum("totalUnits")::int AS units
        FROM "sngpcData"
        WHERE "yearMonth" = ${cur}
        GROUP BY state
      ),
      previous AS (
        SELECT state, sum("totalUnits")::int AS units
        FROM "sngpcData"
        WHERE "yearMonth" = ${prev}
        GROUP BY state
      )
      SELECT c.state,
             c.units AS current_units,
             p.units AS prev_units,
             CASE WHEN p.units > 0
               THEN round((c.units::numeric / p.units - 1) * 100, 1)
               ELSE NULL
             END AS pct_change
      FROM current c
      LEFT JOIN previous p ON p.state = c.state
      ORDER BY c.units DESC
      LIMIT 10
    `);
    return rows.rows as Array<{ state: string; current_units: number; prev_units: number | null; pct_change: number | null }>;
  }),

  /**
   * Top oportunidades competitivas: moléculas com alto volume SNGPC E alta dispersão de preço CMED.
   */
  topOpportunities: authenticatedProcedure.query(async () => {
    const db = getPgDb();
    const { full } = await getSngpcMonths(db);
    if (!full.length) return [];
    const latestFull = full[0]!;
    const rows = await db.execute(sql`
      WITH sngpc_vol AS (
        SELECT "activeIngredient", SUM("totalUnits")::bigint AS total_units
        FROM "sngpcData"
        WHERE "yearMonth" = ${latestFull}
        GROUP BY "activeIngredient"
        HAVING SUM("totalUnits") > 500
      ),
      price_disp AS (
        SELECT
          "activeIngredient",
          COUNT(DISTINCT manufacturer) AS manufacturer_count,
          MIN("cmedPmc"::numeric) AS min_pmc,
          MAX("cmedPmc"::numeric) AS max_pmc,
          ROUND(((MAX("cmedPmc"::numeric) - MIN("cmedPmc"::numeric)) / NULLIF(MIN("cmedPmc"::numeric),0)) * 100, 1) AS dispersion_pct
        FROM medications
        WHERE "cmedPmc" IS NOT NULL AND "cmedPmc" > 0
        GROUP BY "activeIngredient"
        HAVING COUNT(DISTINCT manufacturer) >= 2 AND MIN("cmedPmc"::numeric) > 0
      )
      SELECT
        s."activeIngredient",
        s.total_units,
        p.manufacturer_count,
        p.min_pmc,
        p.max_pmc,
        p.dispersion_pct,
        -- composite score: log(volume) * dispersion
        ROUND(LN(s.total_units::numeric + 1) * p.dispersion_pct, 1) AS opportunity_score
      FROM sngpc_vol s
      JOIN price_disp p ON lower(p."activeIngredient") = lower(s."activeIngredient")
      ORDER BY opportunity_score DESC
      LIMIT 10
    `);

    return (rows.rows as Array<{
      activeIngredient: string;
      total_units: string;
      manufacturer_count: number;
      min_pmc: string;
      max_pmc: string;
      dispersion_pct: string;
      opportunity_score: string;
    }>).map((r) => ({
      activeIngredient: r.activeIngredient,
      totalUnits: Number(r.total_units),
      manufacturerCount: Number(r.manufacturer_count),
      minPmc: parseFloat(r.min_pmc),
      maxPmc: parseFloat(r.max_pmc),
      dispersionPct: parseFloat(r.dispersion_pct),
      opportunityScore: parseFloat(r.opportunity_score),
    }));
  }),
});
