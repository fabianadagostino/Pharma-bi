#!/usr/bin/env node
/**
 * Atualiza municipalities.population com estimativa IBGE (SIDRA tabela 6579).
 * Uso: pnpm run backfill:mun-population
 */
import "dotenv/config";
import pg from "pg";

const SIDRA_URL =
  "https://apisidra.ibge.gov.br/values/t/6579/n6/all/v/9324/p/last%201?format=json";

const connectionString = process.env.PG_DATABASE_URL ?? process.env.DATABASE_URL;
if (!connectionString) {
  console.error("PG_DATABASE_URL não definida");
  process.exit(1);
}

async function main() {
  console.log("Baixando população estimada (IBGE SIDRA)...");
  const res = await fetch(SIDRA_URL);
  if (!res.ok) throw new Error(`SIDRA: ${res.status}`);
  const rows = await res.json();
  const entries = [];
  for (const row of rows) {
    const ibge = String(row.D1C ?? "").trim();
    const raw = String(row.V ?? "").replace(/\./g, "").replace(",", ".");
    const pop = Number(raw);
    if (!ibge || ibge === "D1C" || !Number.isFinite(pop) || pop <= 0) continue;
    entries.push({ ibge, pop: Math.round(pop) });
  }
  console.log(`Linhas válidas: ${entries.length}`);

  const client = new pg.Client({ connectionString });
  await client.connect();

  const BATCH = 500;
  let updated = 0;
  for (let i = 0; i < entries.length; i += BATCH) {
    const batch = entries.slice(i, i + BATCH);
    const values = [];
    const tuples = batch
      .map((entry, bi) => {
        const o = bi * 2 + 1;
        values.push(entry.ibge, entry.pop);
        return `($${o}, $${o + 1}::int)`;
      })
      .join(", ");

    await client.query(
      `UPDATE municipalities AS m
       SET population = v.pop
       FROM (VALUES ${tuples}) AS v(ibge, pop)
       WHERE m."ibgeCode" = v.ibge`,
      values,
    );
    updated += batch.length;
    process.stdout.write(`\r  ${updated} municípios...`);
  }

  const [{ count }] = (
    await client.query(
      `SELECT count(*)::int AS count FROM municipalities WHERE population IS NOT NULL AND population > 0`,
    )
  ).rows;
  console.log(`\nConcluído. Com população: ${count}.`);
  await client.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});