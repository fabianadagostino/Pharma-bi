#!/usr/bin/env node
/**
 * Corrige lat/lng invertidos e zera coordenadas inválidas (fora do Brasil).
 * Uso: node scripts/backfill-pharmacy-coords.mjs
 */
import "dotenv/config";
import pg from "pg";
import { normalizePharmacyCoords } from "./lib/pharmacy-coords.mjs";

const connectionString = process.env.PG_DATABASE_URL ?? process.env.DATABASE_URL;
if (!connectionString) {
  console.error("PG_DATABASE_URL não definida");
  process.exit(1);
}

async function main() {
  const client = new pg.Client({ connectionString });
  await client.connect();
  const { rows } = await client.query(`SELECT id, lat, lng FROM pharmacies WHERE lat IS NOT NULL AND lng IS NOT NULL`);
  let fixed = 0;
  let cleared = 0;
  for (const row of rows) {
    const norm = normalizePharmacyCoords(Number(row.lat), Number(row.lng));
    if (!norm) {
      await client.query(
        `UPDATE pharmacies SET lat = NULL, lng = NULL, geom = NULL WHERE id = $1`,
        [row.id],
      );
      cleared += 1;
      continue;
    }
    if (norm.swapped || norm.lat !== row.lat || norm.lng !== row.lng) {
      await client.query(
        `UPDATE pharmacies SET lat = $1, lng = $2, geom = ST_SetSRID(ST_MakePoint($2, $1), 4326) WHERE id = $3`,
        [norm.lat, norm.lng, row.id],
      );
      fixed += 1;
    }
  }
  console.log(`Farmácias: ${fixed} coordenadas corrigidas, ${cleared} inválidas removidas.`);
  await client.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});