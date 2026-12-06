import { z } from "zod";
import { desc, eq, sql } from "drizzle-orm";
import { adminProcedure, router } from "../_core/trpc";
import { alerts, emailLog, sngpcData, users } from "../../drizzle-pg/schema";
import { getPgDb } from "../db-pg";
import { sendEmail, buildAlertDigestHtml } from "../email";

export const adminRouter = router({
  /** Resumo geral da plataforma para o painel admin. */
  stats: adminProcedure.query(async () => {
    const db = getPgDb();
    const [sngpcStats, userStats, alertStats, emailStats] = await Promise.all([
      db.execute(sql`
        SELECT
          COUNT(*)::int AS rows,
          COUNT(DISTINCT "yearMonth")::int AS months,
          COUNT(DISTINCT "cityIbge")::int AS cities,
          COUNT(DISTINCT "activeIngredient")::int AS ingredients,
          MIN("yearMonth") AS first_month,
          MAX("yearMonth") AS last_month
        FROM "sngpcData"
      `),
      db.execute(sql`
        SELECT
          COUNT(*)::int AS total,
          COUNT(*) FILTER (WHERE role = 'admin')::int AS admins,
          COUNT(*) FILTER (WHERE plan != 'free')::int AS paid
        FROM users
      `),
      db.execute(sql`
        SELECT
          COUNT(*)::int AS total,
          COUNT(*) FILTER (WHERE NOT acknowledged)::int AS unread,
          COUNT(*) FILTER (WHERE severity = 'critical')::int AS critical
        FROM alerts
      `),
      db.execute(sql`
        SELECT COUNT(*)::int AS sent FROM "emailLog"
      `),
    ]);

    return {
      sngpc: (sngpcStats.rows[0] ?? {}) as {
        rows: number; months: number; cities: number;
        ingredients: number; first_month: string; last_month: string;
      },
      users: (userStats.rows[0] ?? {}) as { total: number; admins: number; paid: number },
      alerts: (alertStats.rows[0] ?? {}) as { total: number; unread: number; critical: number },
      emails: (emailStats.rows[0] ?? { sent: 0 }) as { sent: number },
    };
  }),

  /** Lista usuários (paginado). */
  users: adminProcedure
    .input(z.object({ limit: z.number().default(50), offset: z.number().default(0) }))
    .query(async ({ input }) => {
      const db = getPgDb();
      const rows = await db
        .select({
          id: users.id,
          name: users.name,
          email: users.email,
          role: users.role,
          plan: users.plan,
          createdAt: users.createdAt,
          lastSignedIn: users.lastSignedIn,
          emailOptOut: users.emailOptOut,
        })
        .from(users)
        .orderBy(desc(users.createdAt))
        .limit(input.limit)
        .offset(input.offset);

      const totalRes = await db.execute(sql`SELECT COUNT(*)::int AS cnt FROM users`);
      const total = (totalRes.rows[0] as { cnt: number })?.cnt ?? 0;
      return { items: rows, total };
    }),

  /** Altera plano de um usuário. */
  setUserPlan: adminProcedure
    .input(
      z.object({
        userId: z.number(),
        plan: z.enum(["free", "starter", "professional", "enterprise"]),
      }),
    )
    .mutation(async ({ input }) => {
      const db = getPgDb();
      await db
        .update(users)
        .set({ plan: input.plan, planSource: "granted", updatedAt: new Date().toISOString() })
        .where(eq(users.id, input.userId));
      return { ok: true };
    }),

  /** Regera alertas SNGPC a partir do mês mais recente disponível. */
  regenerateAlerts: adminProcedure.mutation(async () => {
    const db = getPgDb();
    const { rows: monthRows } = await db.execute(sql`
      SELECT DISTINCT "yearMonth" FROM "sngpcData" ORDER BY "yearMonth" DESC LIMIT 1
    `);
    const latestMonth = (monthRows[0] as { yearMonth: string } | undefined)?.yearMonth;
    if (!latestMonth) return { ok: false, message: "Sem dados SNGPC." };

    await db.execute(sql`
      DELETE FROM alerts WHERE type IN ('demand_spike','demand_drop') AND (payload->>'yearMonth') = ${latestMonth}
    `);

    // Recalcula alertas via SQL (mesma lógica de alerts.ts generateSngpcAlerts)
    const ym = Number(latestMonth);
    const prevMonths: string[] = [];
    for (let i = 1; i <= 3; i++) {
      let m = (ym % 100) - i;
      let y = Math.floor(ym / 100);
      while (m <= 0) { m += 12; y--; }
      prevMonths.push(`${y}${String(m).padStart(2, "0")}`);
    }

    const refCheck = await db.execute(sql`
      SELECT COUNT(DISTINCT "yearMonth")::int AS cnt FROM "sngpcData"
      WHERE "yearMonth" = ANY(${prevMonths})
    `);
    const refMonths = (refCheck.rows[0] as { cnt: number })?.cnt ?? 0;

    if (refMonths < 1) {
      return { ok: false, message: "Dados insuficientes para calcular alertas (nenhum mês de referência encontrado).", latestMonth };
    }

    await db.execute(sql`
      WITH current_data AS (
        SELECT "cityIbge", state, "activeIngredient", sum("totalUnits") AS units
        FROM "sngpcData" WHERE "yearMonth" = ${latestMonth}
        GROUP BY "cityIbge", state, "activeIngredient"
      ),
      ref_data AS (
        SELECT "cityIbge", "activeIngredient", avg("totalUnits") AS avg_units,
               count(distinct "yearMonth") AS months_count
        FROM "sngpcData" WHERE "yearMonth" = ANY(${prevMonths})
        GROUP BY "cityIbge", "activeIngredient"
      ),
      computed AS (
        SELECT c."cityIbge", c.state, c."activeIngredient",
               c.units::int, r.avg_units::numeric(10,2),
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
          'cityIbge', "cityIbge", 'state', state, 'activeIngredient', "activeIngredient",
          'units', units, 'avgUnits', avg_units, 'ratio', ratio, 'yearMonth', ${latestMonth}
        )
      FROM computed
      WHERE (ratio >= 1.6 AND units >= 50) OR (ratio <= 0.4 AND avg_units >= 50)
      ORDER BY ABS(ratio - 1) DESC
      LIMIT 2000
    `);

    const { rows: cnt } = await db.execute(sql`
      SELECT COUNT(*)::int AS cnt FROM alerts WHERE (payload->>'yearMonth') = ${latestMonth}
    `);
    return {
      ok: true,
      generated: (cnt[0] as { cnt: number })?.cnt ?? 0,
      yearMonth: latestMonth,
      referenceMonths: refMonths,
    };
  }),

  /** Lista meses de dados SNGPC disponíveis. */
  sngpcMonths: adminProcedure.query(async () => {
    const db = getPgDb();
    const { rows } = await db.execute(sql`
      SELECT
        "yearMonth",
        COUNT(DISTINCT "cityIbge")::int AS cities,
        COUNT(DISTINCT "activeIngredient")::int AS ingredients,
        SUM("totalUnits")::bigint AS total_units
      FROM "sngpcData"
      GROUP BY "yearMonth"
      ORDER BY "yearMonth" DESC
    `);
    return rows as Array<{
      yearMonth: string; cities: number; ingredients: number; total_units: string;
    }>;
  }),

  /** Limpa log de emails (para reenvio manual). */
  clearEmailLog: adminProcedure
    .input(z.object({ before: z.string().optional() }))
    .mutation(async ({ input }) => {
      const db = getPgDb();
      if (input.before) {
        await db.execute(sql`DELETE FROM "emailLog" WHERE "createdAt" < ${input.before}`);
      } else {
        await db.execute(sql`DELETE FROM "emailLog"`);
      }
      return { ok: true };
    }),

  /**
   * Envia digest de alertas para todos os usuários com email ativo (não opt-out).
   * Usa dedupe por usuário/dia — não reenvia se já enviado hoje.
   */
  broadcastDigest: adminProcedure.mutation(async () => {
    const db = getPgDb();
    const unread = await db
      .select()
      .from(alerts)
      .where(eq(alerts.acknowledged, false))
      .orderBy(sql`CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END`)
      .limit(50);

    if (unread.length === 0) return { ok: false, message: "Nenhum alerta não reconhecido." };

    const recipients = await db
      .select({ id: users.id, email: users.email, name: users.name })
      .from(users)
      .where(sql`email IS NOT NULL AND "emailOptOut" = false`);

    const appUrl = process.env.APP_URL ?? "https://pharmabi.com.br";
    const today = new Date().toISOString().slice(0, 10);
    const digestItems = unread.map((a) => {
      const p = (a.payload as Record<string, unknown> | null) ?? {};
      return {
        type: a.type ?? "",
        severity: a.severity ?? "",
        activeIngredient: p.activeIngredient as string | undefined,
        state: p.state as string | undefined,
        ratio: p.ratio != null ? Number(p.ratio) : undefined,
        units: p.units != null ? Number(p.units) : undefined,
        yearMonth: p.yearMonth as string | undefined,
      };
    });
    const html = buildAlertDigestHtml(digestItems, appUrl);

    let sent = 0;
    let skipped = 0;
    for (const u of recipients) {
      if (!u.email) continue;
      const ok = await sendEmail({
        to: u.email,
        subject: `[Pharma BI] ${unread.length} alerta(s) aguardando revisão`,
        html,
        dedupeKey: `alert-digest:${u.email}:${today}`,
      });
      if (ok) sent++; else skipped++;
    }

    return { ok: true, sent, skipped, total: recipients.length };
  }),
});
