#!/usr/bin/env node
/**
 * Importa múltiplos meses do SNGPC sequencialmente.
 * Uso: node scripts/import-sngpc-history.mjs [meses=18]
 *
 * Gera os yearMonths desde hoje para trás e importa cada um,
 * pulando os que já existem no banco a menos que --force seja passado.
 */
import "dotenv/config";
import pg from "pg";
import { parse } from "csv-parse";
import { Readable, Transform } from "stream";

const args = process.argv.slice(2);
const monthsBack = parseInt(args.find(a => /^\d+$/.test(a)) ?? "18", 10);
const force = args.includes("--force");

const connectionString = process.env.PG_DATABASE_URL ?? process.env.DATABASE_URL;
if (!connectionString) { console.error("PG_DATABASE_URL não definida"); process.exit(1); }

function normalizeText(v) {
  return String(v ?? "").normalize("NFD").replace(/\p{M}/gu, "").toUpperCase().trim();
}
function normalizeCityName(raw) {
  return normalizeText(raw).replace(/�/g, "").replace(/GOINIA/g, "GOIANIA");
}
function parseQty(v) {
  const n = Number(String(v ?? "").replace(",", ".").trim());
  return Number.isFinite(n) ? Math.round(n) : 0;
}

function monthsToImport(n) {
  const now = new Date();
  // Start from 2 months ago (last month may still be processing at ANVISA)
  const result = [];
  for (let i = 2; i <= n + 1; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const ym = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}`;
    result.push(ym);
  }
  return result;
}

async function importMonth(client, munByKey, stateByIbge, yearMonth) {
  const [year, month] = [yearMonth.slice(0, 4), yearMonth.slice(4, 6)];
  const url = `https://dados.anvisa.gov.br/dados/SNGPC/Industrializados/EDA_Industrializados_${year}${month}.csv`;

  let res;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(60000) });
  } catch (e) {
    console.log(`  [${yearMonth}] Timeout/erro de rede: ${e.message}`);
    return false;
  }
  if (!res.ok) {
    console.log(`  [${yearMonth}] HTTP ${res.status} — arquivo indisponível, pulando`);
    return false;
  }

  const agg = new Map();
  let rows = 0;

  const latin1Decode = new Transform({
    transform(chunk, _enc, cb) {
      cb(null, (Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)).toString("latin1"));
    },
  });

  const parser = Readable.fromWeb(res.body).pipe(latin1Decode).pipe(
    parse({ delimiter: ";", columns: true, bom: true, relax_quotes: true, skip_empty_lines: true }),
  );

  for await (const row of parser) {
    rows++;
    const active = normalizeText(row.DS_PRINCIPIO_ATIVO);
    if (!active) continue;
    const uf = String(row.SG_UF_VENDA ?? "").toUpperCase();
    const cityIbge = munByKey.get(`${uf}|${normalizeCityName(row.NO_MUNICIPIO_VENDA)}`);
    if (!cityIbge) continue;
    const qty = parseQty(row.QT_VENDIDA);
    if (qty <= 0) continue;
    const key = `${cityIbge}|${active}`;
    agg.set(key, (agg.get(key) ?? 0) + qty);
  }

  await client.query(`DELETE FROM "sngpcData" WHERE "yearMonth" = $1`, [yearMonth]);

  const entries = [...agg.entries()];
  const BATCH = 300;
  for (let i = 0; i < entries.length; i += BATCH) {
    const batch = entries.slice(i, i + BATCH);
    const values = [], placeholders = [];
    let idx = 1;
    for (const [key, totalUnits] of batch) {
      const [cityIbge, activeIngredient] = key.split("|");
      const uf = stateByIbge.get(cityIbge) ?? "XX";
      values.push(yearMonth, cityIbge, uf, activeIngredient, totalUnits, "anvisa-sngpc");
      placeholders.push(`($${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++})`);
    }
    await client.query(
      `INSERT INTO "sngpcData" ("yearMonth","cityIbge",state,"activeIngredient","totalUnits",source) VALUES ${placeholders.join(",")}`,
      values,
    );
  }
  console.log(`  [${yearMonth}] ✓  ${rows.toLocaleString("pt-BR")} linhas → ${entries.length.toLocaleString("pt-BR")} agregados`);
  return true;
}

async function main() {
  const client = new pg.Client({ connectionString });
  await client.connect();

  const munRes = await client.query(`SELECT "ibgeCode", state, name FROM municipalities`);
  const munByKey = new Map(), stateByIbge = new Map();
  for (const r of munRes.rows) {
    munByKey.set(`${r.state}|${normalizeText(r.name)}`, r.ibgeCode);
    stateByIbge.set(r.ibgeCode, r.state);
  }

  const existing = new Set(
    (await client.query(`SELECT DISTINCT "yearMonth" FROM "sngpcData"`)).rows.map(r => r.yearMonth),
  );

  const months = monthsToImport(monthsBack);
  console.log(`Meses a importar: ${months.join(", ")}`);
  console.log(`Já no banco: ${[...existing].join(", ") || "nenhum"}`);

  let ok = 0, skipped = 0, failed = 0;
  for (const ym of months) {
    if (!force && existing.has(ym)) {
      console.log(`  [${ym}] já importado — pulando (use --force para reimportar)`);
      skipped++;
      continue;
    }
    process.stdout.write(`  [${ym}] baixando…\r`);
    const success = await importMonth(client, munByKey, stateByIbge, ym);
    if (success) ok++; else failed++;
  }

  console.log(`\nConcluído: ${ok} importados, ${skipped} pulados, ${failed} indisponíveis.`);
  await client.end();
}

main().catch(e => { console.error(e); process.exit(1); });
