#!/usr/bin/env node
/**
 * Sincroniza farmácias (CNES tipo 43) via API Dados Abertos do MS → tabela pharmacies.
 * Dados ficam no Postgres; a app não depende da API em tempo real.
 *
 * Uso:
 *   PG_DATABASE_URL=... node scripts/sync-cnes-pharmacies.mjs
 *   node scripts/sync-cnes-pharmacies.mjs --max-pages 5   # amostra
 */
import "dotenv/config";
import pg from "pg";
import { ufSiglaFromIbgeCode } from "./lib/br-uf.mjs";
import { normalizePharmacyCoords } from "./lib/pharmacy-coords.mjs";

const API_BASE = "https://apidadosabertos.saude.gov.br/cnes/estabelecimentos";
const PHARMACY_TYPE = 43;
const PAGE_SIZE = 20;

const connectionString = process.env.PG_DATABASE_URL ?? process.env.DATABASE_URL;
if (!connectionString) {
  console.error("PG_DATABASE_URL não definida");
  process.exit(1);
}

const args = process.argv.slice(2);
const maxPagesArg = args.find((a, i) => args[i - 1] === "--max-pages");
const maxPages = maxPagesArg ? Number(maxPagesArg) : Infinity;

function onlyDigits(v) {
  if (v == null) return "";
  return String(v).replace(/\D/g, "");
}

function buildAddress(row) {
  const parts = [
    row.endereco_estabelecimento,
    row.numero_estabelecimento,
    row.bairro_estabelecimento,
  ].filter(Boolean);
  return parts.join(", ") || null;
}

function resolveCnpj(row) {
  const own = onlyDigits(row.numero_cnpj);
  if (own.length >= 14) return own.slice(0, 14);
  const mant = onlyDigits(row.numero_cnpj_entidade);
  if (mant.length >= 14) return mant.slice(0, 14);
  const cnes = onlyDigits(row.codigo_cnes);
  if (cnes) return `CNES${cnes.padStart(7, "0")}`;
  return null;
}

async function fetchPage(offset) {
  const qs = new URLSearchParams({
    codigo_tipo_unidade: String(PHARMACY_TYPE),
    status: "1",
    limit: String(PAGE_SIZE),
    offset: String(offset),
  });
  const res = await fetch(`${API_BASE}?${qs}`, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`CNES API ${res.status} offset=${offset}`);
  const json = await res.json();
  return json.estabelecimentos ?? [];
}

async function main() {
  const client = new pg.Client({ connectionString });
  await client.connect();

  const munRes = await client.query(`SELECT "ibgeCode", state FROM municipalities`);
  const munByPrefix = new Map();
  for (const row of munRes.rows) {
    const prefix = row.ibgeCode.slice(0, 6);
    if (!munByPrefix.has(prefix)) munByPrefix.set(prefix, row.ibgeCode);
  }

  let offset = 0;
  let page = 0;
  let upserted = 0;
  let skipped = 0;

  while (page < maxPages) {
    const batch = await fetchPage(offset);
    if (!batch.length) break;
    page += 1;

    for (const row of batch) {
      const cnpj = resolveCnpj(row);
      if (!cnpj) {
        skipped += 1;
        continue;
      }

      const uf = ufSiglaFromIbgeCode(row.codigo_uf);
      const munPrefix = onlyDigits(row.codigo_municipio).slice(0, 6);
      const cityIbge = munByPrefix.get(munPrefix);
      if (!uf || !cityIbge) {
        skipped += 1;
        continue;
      }

      const name = (row.nome_fantasia || row.nome_razao_social || "Drogaria").trim();
      const neighborhood = row.bairro_estabelecimento?.trim() || null;
      const address = buildAddress(row);
      const latRaw = row.latitude_estabelecimento_decimo_grau;
      const lngRaw = row.longitude_estabelecimento_decimo_grau;
      const latNum = latRaw == null || latRaw === "" ? null : Number(latRaw);
      const lngNum = lngRaw == null || lngRaw === "" ? null : Number(lngRaw);
      const norm =
        latNum != null && lngNum != null ? normalizePharmacyCoords(latNum, lngNum) : null;
      const lat = norm?.lat ?? null;
      const lng = norm?.lng ?? null;
      const hasCoords = lat != null && lng != null;

      await client.query(
        `INSERT INTO pharmacies (cnpj, name, address, neighborhood, "cityIbge", state, lat, lng, geom, source)
         VALUES ($1, $2, $3, $4, $5, $6, $7::float8, $8::float8,
           CASE WHEN $9 THEN ST_SetSRID(ST_MakePoint($8::float8, $7::float8), 4326) ELSE NULL END,
           'cnes-api')
         ON CONFLICT (cnpj) DO UPDATE SET
           name = EXCLUDED.name,
           address = EXCLUDED.address,
           neighborhood = EXCLUDED.neighborhood,
           "cityIbge" = EXCLUDED."cityIbge",
           state = EXCLUDED.state,
           lat = EXCLUDED.lat,
           lng = EXCLUDED.lng,
           geom = EXCLUDED.geom,
           source = EXCLUDED.source`,
        [cnpj, name, address, neighborhood, cityIbge, uf, hasCoords ? lat : null, hasCoords ? lng : null, hasCoords],
      );
      upserted += 1;
    }

    process.stdout.write(`\rPágina ${page} · ${upserted} upserts · ${skipped} ignorados`);
    offset += PAGE_SIZE;
  }

  console.log(`\nConcluído: ${upserted} farmácias sincronizadas (${skipped} ignoradas).`);
  await client.end();
}

main().catch((err) => {
  console.error("Erro:", err);
  process.exit(1);
});