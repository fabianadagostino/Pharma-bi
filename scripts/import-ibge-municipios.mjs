#!/usr/bin/env node
/**
 * Importa municípios do IBGE (API pública) para a tabela municipalities.
 * Uso: PG_DATABASE_URL=... node scripts/import-ibge-municipios.mjs
 */
import "dotenv/config";
import pg from "pg";

const connectionString = process.env.PG_DATABASE_URL ?? process.env.DATABASE_URL;
if (!connectionString) {
  console.error("PG_DATABASE_URL não definida");
  process.exit(1);
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} → ${res.status}`);
  return res.json();
}

const client = new pg.Client({ connectionString });

async function main() {
  console.log("Buscando municípios da API do IBGE...");
  const munis = await fetchJson(
    "https://servicodados.ibge.gov.br/api/v1/localidades/municipios?view=nivelado"
  );
  console.log(`Recebidos ${munis.length} municípios`);

  await client.connect();
  await client.query("DELETE FROM municipalities");

  const BATCH = 500;
  let inserted = 0;

  for (let i = 0; i < munis.length; i += BATCH) {
    const batch = munis.slice(i, i + BATCH);
    const values = [];
    const placeholders = [];
    let idx = 1;

    for (const m of batch) {
      const params = [
        String(m.id ?? m["municipio-id"]),
        m.nome ?? m["municipio-nome"],
        m["UF-sigla"],
        null, // population
        null, // idh
        null, // lat
        null, // lng
      ];
      placeholders.push(`(${params.map(() => `$${idx++}`).join(", ")})`);
      values.push(...params);
    }

    await client.query(
      `INSERT INTO municipalities ("ibgeCode", "name", "state", "population", "idh", "lat", "lng")
       VALUES ${placeholders.join(", ")}`,
      values
    );
    inserted += batch.length;
    process.stdout.write(`\r  ${inserted} inseridos...`);
  }

  console.log(`\nImportação concluída: ${inserted} municípios`);
  await client.end();
}

main().catch((err) => {
  console.error("Erro:", err);
  process.exit(1);
});
