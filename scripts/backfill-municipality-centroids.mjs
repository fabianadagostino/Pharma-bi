#!/usr/bin/env node
/**
 * Preenche lat/lng em municipalities a partir do GeoJSON IBGE (centróide do polígono).
 * Uso: node scripts/backfill-municipality-centroids.mjs
 */
import "dotenv/config";
import { readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const __dirname = dirname(fileURLToPath(import.meta.url));
const GEO = join(__dirname, "../client/public/geo/br-municipios.geojson");

function centroid(geometry) {
  const pts = [];
  if (geometry?.type === "Polygon") {
    for (const c of geometry.coordinates[0]) pts.push(c);
  } else if (geometry?.type === "MultiPolygon") {
    for (const poly of geometry.coordinates) for (const c of poly[0]) pts.push(c);
  }
  if (!pts.length) return null;
  let sx = 0;
  let sy = 0;
  for (const [x, y] of pts) {
    sx += x;
    sy += y;
  }
  return { lng: sx / pts.length, lat: sy / pts.length };
}

async function main() {
  const connectionString = process.env.PG_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!connectionString) {
    console.error("PG_DATABASE_URL não definida");
    process.exit(1);
  }
  const raw = await readFile(GEO, "utf8");
  const geo = JSON.parse(raw);
  const client = new pg.Client({ connectionString });
  await client.connect();
  let updated = 0;
  for (const f of geo.features ?? []) {
    const cod = String(f.properties?.cod ?? "").trim();
    if (!cod) continue;
    const c = centroid(f.geometry);
    if (!c) continue;
    const res = await client.query(
      `UPDATE municipalities SET lat = $1, lng = $2 WHERE "ibgeCode" = $3`,
      [c.lat, c.lng, cod],
    );
    updated += res.rowCount ?? 0;
  }
  console.log(`Centroides atualizados: ${updated} linhas (por prefixo IBGE 6 dígitos).`);
  await client.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});