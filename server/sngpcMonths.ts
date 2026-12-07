import { sql } from "drizzle-orm";
import type { getPgDb } from "./db-pg";

type Db = ReturnType<typeof getPgDb>;

/**
 * Meses do SNGPC separados em completos e parciais, do mais recente ao mais antigo.
 *
 * A ANVISA publica o mês corrente (e às vezes o anterior) ainda incompleto. Comparar
 * um mês parcial com um cheio gera quedas falsas em tudo. Regra (a mesma de
 * scripts/generate-alerts.mjs e scripts/detect-stockouts.mjs): o mês é "completo"
 * quando o volume total é ≥ 60% da mediana dos meses importados.
 */
export async function getSngpcMonths(db: Db): Promise<{ full: string[]; partial: string[] }> {
  const res = await db.execute(sql`
    SELECT "yearMonth", sum("totalUnits")::bigint AS units
    FROM "sngpcData"
    GROUP BY "yearMonth"
    ORDER BY "yearMonth" DESC
  `);
  const rows = (res.rows as Array<{ yearMonth: string; units: string }>).map((r) => ({
    ym: r.yearMonth,
    units: Number(r.units),
  }));
  if (!rows.length) return { full: [], partial: [] };
  const sorted = rows.map((r) => r.units).sort((a, b) => a - b);
  const threshold = (sorted[Math.floor(sorted.length / 2)] ?? 0) * 0.6;
  return {
    full: rows.filter((r) => r.units >= threshold).map((r) => r.ym),
    partial: rows.filter((r) => r.units < threshold).map((r) => r.ym),
  };
}
