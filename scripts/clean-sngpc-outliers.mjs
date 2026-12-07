#!/usr/bin/env node
/**
 * Corrige valores impossíveis em sngpcData (erros de digitação nos dados abertos da ANVISA).
 *
 * Contexto: o CSV do SNGPC traz linhas com QT_VENDIDA absurda — ex.: ~790.000 unidades de
 * testosterona num município de 10 mil habitantes, num único mês. Muitos valores ficam perto de
 * 789xxx, o prefixo de EAN brasileiro: provavelmente o código de barras foi digitado no campo
 * de quantidade. Um único valor desses distorce ranking, MoM e score da página Alta demanda.
 *
 * Regra (por município × princípio ativo):
 *   valor do mês ≥ PISO  E  valor > FATOR × max(mediana dos OUTROS meses, MED_MIN)
 *   → substitui pela mediana dos outros meses e marca source = 'anvisa-sngpc-corrigido'.
 * Idempotente: após a correção o valor fica igual à mediana e não é mais sinalizado.
 *
 * Uso:
 *   node scripts/clean-sngpc-outliers.mjs            # aplica
 *   node scripts/clean-sngpc-outliers.mjs --dry-run  # só lista
 */
import "dotenv/config";
import pg from "pg";

const PISO = 5000;
const FATOR = 20;
const MED_MIN = 50;

const dryRun = process.argv.includes("--dry-run");
const connectionString = process.env.PG_DATABASE_URL ?? process.env.DATABASE_URL;
if (!connectionString) {
  console.error("PG_DATABASE_URL não definida");
  process.exit(1);
}

async function main() {
  const client = new pg.Client({ connectionString });
  await client.connect();

  const { rows } = await client.query(
    `
    WITH cand AS (
      SELECT a.id, a."yearMonth", a.state, a."cityIbge", a."activeIngredient", a."totalUnits",
        (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY b."totalUnits")
           FROM "sngpcData" b
          WHERE b."cityIbge" = a."cityIbge"
            AND b."activeIngredient" = a."activeIngredient"
            AND b.id <> a.id) AS med
      FROM "sngpcData" a
      WHERE a."totalUnits" >= $1
    )
    SELECT * FROM cand
    WHERE med IS NOT NULL AND "totalUnits" > $2 * GREATEST(med, $3)
    ORDER BY "totalUnits" DESC
    `,
    [PISO, FATOR, MED_MIN],
  );

  console.log(`SNGPC: ${rows.length} valores impossíveis encontrados.`);
  for (const r of rows.slice(0, 10)) {
    console.log(
      `  ${r.yearMonth} ${r.state} ${r.cityIbge} ${r.activeIngredient}: ${r.totalUnits} → ${Math.round(Number(r.med))}`,
    );
  }
  if (rows.length > 10) console.log(`  … e mais ${rows.length - 10}`);

  if (!dryRun && rows.length > 0) {
    await client.query("BEGIN");
    for (const r of rows) {
      await client.query(
        `UPDATE "sngpcData" SET "totalUnits" = $1, source = 'anvisa-sngpc-corrigido' WHERE id = $2`,
        [Math.round(Number(r.med)), r.id],
      );
    }
    await client.query("COMMIT");
    console.log(`Corrigidos ${rows.length} registros.`);
  } else if (dryRun) {
    console.log("--dry-run: nada alterado.");
  }

  await client.end();
}

main().catch((err) => {
  console.error("Erro:", err);
  process.exit(1);
});
