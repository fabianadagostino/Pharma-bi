#!/usr/bin/env node
/**
 * Aplica migrations SQL pendentes do diretório drizzle-pg/migrations/ no Postgres.
 * Idempotente: grava em _migrations quais já rodaram.
 *
 * Uso: PG_DATABASE_URL=... node scripts/db-migrate-pg.mjs
 */
import "dotenv/config";
import pg from "pg";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, "../drizzle-pg/migrations");

const connectionString = process.env.PG_DATABASE_URL ?? process.env.DATABASE_URL;
if (!connectionString) {
  console.error("PG_DATABASE_URL não definida");
  process.exit(1);
}

const client = new pg.Client({ connectionString });

async function main() {
  await client.connect();

  await client.query(`
    CREATE TABLE IF NOT EXISTS _migrations (
      name TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);

  const { rows: applied } = await client.query("SELECT name FROM _migrations ORDER BY name");
  const appliedSet = new Set(applied.map((r) => r.name));

  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  let count = 0;
  for (const file of files) {
    if (appliedSet.has(file)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf-8");
    console.log(`Aplicando ${file}...`);
    await client.query(sql);
    await client.query("INSERT INTO _migrations (name) VALUES ($1)", [file]);
    count++;
  }

  if (count === 0) {
    console.log("Nenhuma migration pendente.");
  } else {
    console.log(`${count} migration(s) aplicada(s).`);
  }

  await client.end();
}

main().catch((err) => {
  console.error("Erro ao rodar migrations:", err);
  process.exit(1);
});
