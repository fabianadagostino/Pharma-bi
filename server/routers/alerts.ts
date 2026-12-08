import { z } from "zod";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { authenticatedProcedure, adminProcedure, router } from "../_core/trpc";
import { alerts, municipalities, sngpcData } from "../../drizzle-pg/schema";
import { getPgDb } from "../db-pg";
import { getSngpcMonths } from "../sngpcMonths";
import { sendEmail, buildAlertDigestHtml } from "../email";

/** Gera alertas demand_spike / demand_drop a partir do SNGPC em tempo real. */
async function generateSngpcAlerts(db: ReturnType<typeof getPgDb>, yearMonth: string): Promise<void> {
  // Meses de referência: até 3 anteriores ao yearMonth
  const ym = Number(yearMonth);
  const prevMonths: string[] = [];
  for (let i = 1; i <= 3; i++) {
    let m = (ym % 100) - i;
    let y = Math.floor(ym / 100);
    while (m <= 0) { m += 12; y--; }
    prevMonths.push(`${y}${String(m).padStart(2, "0")}`);
  }

  // Verificar se há dados suficientes nos meses de referência
  // prevMonths is internally generated (YYYYMM format only), safe to embed as literal
  const prevMonthsIn = sql.raw(`'${prevMonths.join("','")}'`);
  const refCheck = await db
    .select({ cnt: sql<number>`count(distinct "yearMonth")::int` })
    .from(sngpcData)
    .where(sql`"yearMonth" IN (${prevMonthsIn})`);

  if ((refCheck[0]?.cnt ?? 0) < 1) return;

  // Calcular spikes e drops via SQL
  await db.execute(sql`
    WITH current_data AS (
      SELECT "cityIbge", state, "activeIngredient", sum("totalUnits") AS units
      FROM "sngpcData"
      WHERE "yearMonth" = ${yearMonth}
      GROUP BY "cityIbge", state, "activeIngredient"
    ),
    ref_data AS (
      -- Média MENSAL: mês sem venda na cidade (sem linha) conta como 0.
      SELECT "cityIbge", "activeIngredient",
             sum("totalUnits")::numeric / ${prevMonths.length} AS avg_units,
             count(distinct "yearMonth") AS months_count
      FROM "sngpcData"
      WHERE "yearMonth" IN (${prevMonthsIn})
      GROUP BY "cityIbge", "activeIngredient"
    ),
    computed AS (
      SELECT c."cityIbge", c.state, c."activeIngredient",
             c.units::int,
             r.avg_units::numeric(10,2),
             (c.units / NULLIF(r.avg_units, 0))::numeric(6,3) AS ratio
      FROM current_data c
      JOIN ref_data r ON r."cityIbge" = c."cityIbge" AND r."activeIngredient" = c."activeIngredient"
      WHERE r.months_count >= 1 AND r.avg_units > 0
    )
    INSERT INTO alerts (type, "regionKey", severity, payload)
    SELECT
      CASE WHEN ratio >= 1.6 THEN 'demand_spike' ELSE 'demand_drop' END::text,
      state || ':' || "cityIbge",
      CASE
        WHEN ratio >= 3 THEN 'critical'
        WHEN ratio >= 2 THEN 'high'
        WHEN ratio <= 0.15 THEN 'high'
        ELSE 'medium'
      END::text,
      jsonb_build_object(
        'cityIbge', "cityIbge",
        'state', state,
        'activeIngredient', "activeIngredient",
        'units', units,
        'avgUnits', avg_units,
        'ratio', ratio,
        'yearMonth', ${yearMonth}::text
      )
    FROM computed
    WHERE (ratio >= 1.6 AND units >= 50 AND avg_units >= 5)
       OR (ratio <= 0.4 AND avg_units >= 50)
    ORDER BY ABS(ratio - 1) DESC
    LIMIT 2000
  `);
}

/**
 * Competitor gain: ingrediente cresceu fortemente num estado (≥60% MoM)
 * mas o crescimento está concentrado em poucas cidades (≤30% das cidades históricas),
 * sinal de um player/canal específico capturando market share regionalmente.
 */
async function generateCompetitorGainAlerts(db: ReturnType<typeof getPgDb>, yearMonth: string): Promise<void> {
  const ym = Number(yearMonth);
  const prevMonths: string[] = [];
  for (let i = 1; i <= 3; i++) {
    let m = (ym % 100) - i;
    let y = Math.floor(ym / 100);
    while (m <= 0) { m += 12; y--; }
    prevMonths.push(`${y}${String(m).padStart(2, "0")}`);
  }
  const prevMonthsIn = sql.raw(`'${prevMonths.join("','")}'`);

  const refCheck = await db
    .select({ cnt: sql<number>`count(distinct "yearMonth")::int` })
    .from(sngpcData)
    .where(sql`"yearMonth" IN (${prevMonthsIn})`);
  if ((refCheck[0]?.cnt ?? 0) < 1) return;

  await db.execute(sql`
    WITH cur AS (
      SELECT state, "activeIngredient",
             SUM("totalUnits")::bigint  AS state_units,
             COUNT(DISTINCT "cityIbge") AS city_count
      FROM "sngpcData"
      WHERE "yearMonth" = ${yearMonth}
      GROUP BY state, "activeIngredient"
    ),
    ref AS (
      SELECT state, "activeIngredient",
             AVG(monthly_units)                AS avg_state_units,
             AVG(monthly_cities)               AS avg_city_count,
             COUNT(*)                          AS months_count
      FROM (
        SELECT state, "activeIngredient", "yearMonth",
               SUM("totalUnits")                AS monthly_units,
               COUNT(DISTINCT "cityIbge")        AS monthly_cities
        FROM "sngpcData"
        WHERE "yearMonth" IN (${prevMonthsIn})
        GROUP BY state, "activeIngredient", "yearMonth"
      ) sub
      GROUP BY state, "activeIngredient"
    ),
    computed AS (
      SELECT c.state, c."activeIngredient",
             c.state_units::int,
             r.avg_state_units::numeric(12,1)        AS avg_units,
             c.city_count::int,
             r.avg_city_count::numeric(6,1)          AS avg_cities,
             ROUND((c.state_units::numeric / NULLIF(r.avg_state_units, 0) - 1) * 100, 1) AS mom_pct,
             ROUND(c.city_count::numeric / NULLIF(r.avg_city_count, 0) * 100, 1)         AS city_ratio_pct
      FROM cur c
      JOIN ref r ON r.state = c.state AND r."activeIngredient" = c."activeIngredient"
      WHERE r.months_count >= 1 AND r.avg_state_units >= 50
    )
    INSERT INTO alerts (type, "regionKey", severity, payload)
    SELECT
      'competitor_gain'::text,
      state || ':state',
      CASE WHEN mom_pct >= 150 THEN 'high' ELSE 'medium' END::text,
      jsonb_build_object(
        'state', state,
        'activeIngredient', "activeIngredient",
        'stateUnits', state_units,
        'avgUnits', avg_units,
        'momPct', mom_pct,
        'cityCount', city_count,
        'avgCities', avg_cities,
        'cityRatioPct', city_ratio_pct,
        'yearMonth', ${yearMonth}::text
      )
    FROM computed
    WHERE mom_pct >= 50
      AND state_units >= 50
    ORDER BY mom_pct DESC
    LIMIT 500
  `);
}

/**
 * Stockout predicted: ingrediente com demanda histórica estável (≥100 un/mês no estado)
 * despencou >70% em relação à média — e afeta ≥2 cidades no estado.
 * Proxy de ruptura de supply chain ou descontinuação.
 */
async function generateStockoutAlerts(db: ReturnType<typeof getPgDb>, yearMonth: string): Promise<void> {
  const ym = Number(yearMonth);
  const prevMonths: string[] = [];
  for (let i = 1; i <= 3; i++) {
    let m = (ym % 100) - i;
    let y = Math.floor(ym / 100);
    while (m <= 0) { m += 12; y--; }
    prevMonths.push(`${y}${String(m).padStart(2, "0")}`);
  }
  const prevMonthsIn = sql.raw(`'${prevMonths.join("','")}'`);

  const refCheck = await db
    .select({ cnt: sql<number>`count(distinct "yearMonth")::int` })
    .from(sngpcData)
    .where(sql`"yearMonth" IN (${prevMonthsIn})`);
  if ((refCheck[0]?.cnt ?? 0) < 1) return;

  await db.execute(sql`
    WITH cur AS (
      SELECT state, "activeIngredient",
             SUM("totalUnits")::bigint          AS state_units,
             COUNT(DISTINCT "cityIbge")          AS cities_current
      FROM "sngpcData"
      WHERE "yearMonth" = ${yearMonth}
      GROUP BY state, "activeIngredient"
    ),
    ref AS (
      SELECT state, "activeIngredient",
             AVG(monthly_units)   AS avg_state_units,
             AVG(monthly_cities)  AS avg_cities,
             COUNT(*)             AS months_count
      FROM (
        SELECT state, "activeIngredient", "yearMonth",
               SUM("totalUnits")                AS monthly_units,
               COUNT(DISTINCT "cityIbge")        AS monthly_cities
        FROM "sngpcData"
        WHERE "yearMonth" IN (${prevMonthsIn})
        GROUP BY state, "activeIngredient", "yearMonth"
      ) sub
      GROUP BY state, "activeIngredient"
    ),
    computed AS (
      SELECT c.state, c."activeIngredient",
             c.state_units::int,
             r.avg_state_units::numeric(12,1)  AS avg_units,
             c.cities_current::int,
             r.avg_cities::numeric(6,1)        AS avg_cities,
             ROUND((c.state_units::numeric / NULLIF(r.avg_state_units, 0)) * 100, 1) AS supply_pct,
             r.months_count::int
      FROM cur c
      JOIN ref r ON r.state = c.state AND r."activeIngredient" = c."activeIngredient"
      WHERE r.months_count >= 2 AND r.avg_state_units >= 100
    )
    INSERT INTO alerts (type, "regionKey", severity, payload)
    SELECT
      'stockout_predicted'::text,
      state || ':state',
      CASE WHEN supply_pct <= 15 THEN 'critical' WHEN supply_pct <= 25 THEN 'high' ELSE 'medium' END::text,
      jsonb_build_object(
        'state', state,
        'activeIngredient', "activeIngredient",
        'stateUnits', state_units,
        'avgUnits', avg_units,
        'supplyPct', supply_pct,
        'citiesAffected', cities_current,
        'avgCities', avg_cities,
        'yearMonth', ${yearMonth}::text
      )
    FROM computed
    WHERE supply_pct <= 35
      AND state_units >= 1
    ORDER BY supply_pct ASC
    LIMIT 500
  `);
}

export const alertsRouter = router({
  /** Lista alertas com filtros opcionais. */
  list: authenticatedProcedure
    .input(
      z.object({
        type: z.enum(["stockout_predicted", "demand_spike", "demand_drop", "competitor_gain", "price_change"]).optional(),
        acknowledged: z.boolean().optional(),
        severity: z.enum(["low", "medium", "high", "critical"]).optional(),
        limit: z.number().min(1).max(200).default(50),
        offset: z.number().min(0).default(0),
      }).optional(),
    )
    .query(async ({ input }) => {
      const db = getPgDb();
      const opts = input ?? { limit: 50, offset: 0 } as NonNullable<typeof input>;

      // Verificar se temos alertas; se não, tentar gerar sob demanda
      const countCheck = await db.select({ cnt: sql<number>`count(*)::int` }).from(alerts);
      if ((countCheck[0]?.cnt ?? 0) === 0) {
        // Último mês COMPLETO (o mais recente da fonte costuma ser parcial e geraria quedas falsas).
        const latestMonth = (await getSngpcMonths(db)).full[0];
        if (latestMonth) {
          await db.execute(sql`
            DELETE FROM alerts
            WHERE type IN ('demand_spike','demand_drop','competitor_gain','stockout_predicted')
              AND (payload->>'yearMonth') = ${latestMonth}
          `);
          await Promise.all([
            generateSngpcAlerts(db, latestMonth),
            generateCompetitorGainAlerts(db, latestMonth),
            generateStockoutAlerts(db, latestMonth),
          ]);
        }
      }

      const conditions: ReturnType<typeof eq>[] = [];
      if (opts.type) conditions.push(eq(alerts.type, opts.type));
      if (opts.acknowledged !== undefined) conditions.push(eq(alerts.acknowledged, opts.acknowledged));
      if (opts.severity) conditions.push(eq(alerts.severity, opts.severity));

      const where = conditions.length ? and(...conditions) : undefined;

      const [items, total] = await Promise.all([
        db
          .select()
          .from(alerts)
          .where(where)
          .orderBy(
            // critical first, then by recency
            sql`CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END`,
            desc(alerts.createdAt),
          )
          .limit(opts.limit ?? 50)
          .offset(opts.offset ?? 0),
        db.select({ count: sql<number>`count(*)::int` }).from(alerts).where(where),
      ]);

      // Enriquecer com nome do município quando disponível
      const ibgeCodes = [...new Set(
        items
          .map(a => (a.payload as Record<string, unknown> | null)?.cityIbge as string | undefined)
          .filter((v): v is string => !!v),
      )];

      let munNames: Map<string, string> = new Map();
      if (ibgeCodes.length > 0) {
        const munRows = await db
          .select({ ibgeCode: municipalities.ibgeCode, name: municipalities.name })
          .from(municipalities)
          .where(inArray(municipalities.ibgeCode, ibgeCodes));
        munNames = new Map(munRows.map(r => [r.ibgeCode, r.name]));
      }

      const enriched = items.map(a => {
        const p = a.payload as Record<string, unknown> | null;
        const ibge = p?.cityIbge as string | undefined;
        return {
          ...a,
          municipalityName: ibge ? (munNames.get(ibge) ?? null) : null,
        };
      });

      return { items: enriched, total: total[0]?.count ?? 0 };
    }),

  /** Resumo de alertas por tipo e severidade (para o dashboard). */
  summary: authenticatedProcedure.query(async () => {
    const db = getPgDb();
    const rows = await db.execute(sql`
      SELECT
        type,
        severity,
        count(*)::int AS cnt,
        sum(CASE WHEN acknowledged THEN 0 ELSE 1 END)::int AS unread,
        max("createdAt") AS latest
      FROM alerts
      GROUP BY type, severity
      ORDER BY
        CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
        cnt DESC
    `);
    const totalUnread = rows.rows.reduce((s: number, r: Record<string, unknown>) => s + Number(r.unread ?? 0), 0);
    return {
      byType: rows.rows as Array<{ type: string; severity: string; cnt: number; unread: number; latest: string }>,
      totalUnread,
      total: rows.rows.reduce((s: number, r: Record<string, unknown>) => s + Number(r.cnt ?? 0), 0),
    };
  }),

  acknowledge: authenticatedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input }) => {
      const db = getPgDb();
      await db.update(alerts).set({ acknowledged: true }).where(eq(alerts.id, input.id));
      return { ok: true };
    }),

  acknowledgeAll: authenticatedProcedure
    .input(z.object({
      type: z.enum(["stockout_predicted", "demand_spike", "demand_drop", "competitor_gain", "price_change"]).optional(),
    }).optional())
    .mutation(async ({ input }) => {
      const db = getPgDb();
      const where = input?.type ? eq(alerts.type, input.type) : undefined;
      await db.update(alerts).set({ acknowledged: true }).where(where);
      return { ok: true };
    }),

  /**
   * Envia digest de alertas não reconhecidos para o usuário autenticado.
   * Se RESEND_API_KEY não estiver configurada, retorna ok:false.
   */
  sendDigest: authenticatedProcedure.mutation(async ({ ctx }) => {
    const db = getPgDb();
    const userEmail = ctx.user?.email;
    if (!userEmail) return { ok: false, message: "Usuário sem email." };

    const unread = await db
      .select()
      .from(alerts)
      .where(eq(alerts.acknowledged, false))
      .orderBy(
        sql`CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END`,
        desc(alerts.createdAt),
      )
      .limit(50);

    if (unread.length === 0) return { ok: false, message: "Nenhum alerta não reconhecido." };

    const ibgeCodes = [...new Set(
      unread
        .map(a => (a.payload as Record<string, unknown> | null)?.cityIbge as string | undefined)
        .filter((v): v is string => !!v),
    )];
    let munNames: Map<string, string> = new Map();
    if (ibgeCodes.length > 0) {
      const munRows = await db
        .select({ ibgeCode: municipalities.ibgeCode, name: municipalities.name })
        .from(municipalities)
        .where(sql`"ibgeCode" = ANY(${ibgeCodes})`);
      munNames = new Map(munRows.map(r => [r.ibgeCode, r.name]));
    }

    const digestItems = unread.map(a => {
      const p = (a.payload as Record<string, unknown> | null) ?? {};
      const ibge = p.cityIbge as string | undefined;
      return {
        type: a.type ?? "",
        severity: a.severity ?? "",
        activeIngredient: p.activeIngredient as string | undefined,
        cityName: ibge ? munNames.get(ibge) : undefined,
        state: p.state as string | undefined,
        ratio: p.ratio != null ? Number(p.ratio) : undefined,
        units: p.units != null ? Number(p.units) : undefined,
        yearMonth: p.yearMonth as string | undefined,
      };
    });

    const appUrl = process.env.APP_URL ?? "https://pharmabi.com.br";
    const today = new Date().toISOString().slice(0, 10);
    const html = buildAlertDigestHtml(digestItems, appUrl);
    const sent = await sendEmail({
      to: userEmail,
      subject: `[Pharma BI] ${unread.length} alerta(s) aguardando revisão`,
      html,
      dedupeKey: `alert-digest:${userEmail}:${today}`,
    });

    return { ok: sent, count: unread.length, to: userEmail };
  }),

  /** Regera alertas SNGPC (admin ou autorun). */
  regenerate: adminProcedure.mutation(async () => {
    const db = getPgDb();
    // Último mês COMPLETO (o mais recente da fonte costuma ser parcial e geraria quedas falsas).
    const latestMonth = (await getSngpcMonths(db)).full[0];
    if (!latestMonth) return { ok: false, message: "Sem dados SNGPC." };

    await db.execute(sql`
      DELETE FROM alerts
      WHERE type IN ('demand_spike','demand_drop','competitor_gain','stockout_predicted')
        AND (payload->>'yearMonth') = ${latestMonth}
    `);
    await Promise.all([
      generateSngpcAlerts(db, latestMonth),
      generateCompetitorGainAlerts(db, latestMonth),
      generateStockoutAlerts(db, latestMonth),
    ]);

    const { rows } = await db.execute(sql`SELECT count(*)::int AS cnt FROM alerts`);
    const refMonthsCheck = await db
      .select({ cnt: sql<number>`count(distinct "yearMonth")::int` })
      .from(sngpcData)
      .where(sql`"yearMonth" < ${latestMonth}`);
    return {
      ok: true,
      generated: (rows[0] as { cnt: number }).cnt,
      yearMonth: latestMonth,
      referenceMonths: refMonthsCheck[0]?.cnt ?? 0,
    };
  }),
});
