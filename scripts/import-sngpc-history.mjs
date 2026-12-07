#!/usr/bin/env node
/**
 * Importa múltiplos meses do SNGPC sequencialmente.
 * Uso:
 *   node scripts/import-sngpc-history.mjs            # auto-descobre meses disponíveis no ANVISA
 *   node scripts/import-sngpc-history.mjs 202601 202602 202603  # meses explícitos
 *   node scripts/import-sngpc-history.mjs --force    # reimporta todos
 */
import "dotenv/config";
import pg from "pg";
import { parse } from "csv-parse";
import { Readable, Transform } from "stream";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const args = process.argv.slice(2);
const force = args.includes("--force");
// Meses explícitos passados como argumento (formato YYYYMM)
const explicitMonths = args.filter(a => /^\d{6}$/.test(a));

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

/** Auto-descobre meses disponíveis no ANVISA via índice HTML. */
async function discoverAvailableMonths() {
  let res;
  try {
    res = await fetch("https://dados.anvisa.gov.br/dados/SNGPC/Industrializados/", {
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    return null;
  }
  if (!res.ok) return null;
  const html = await res.text();
  const matches = [...html.matchAll(/EDA_Industrializados_(\d{6})\.csv/g)];
  const months = [...new Set(matches.map(m => m[1]))].sort((a, b) => a.localeCompare(b));
  return months;
}

async function importMonth(client, munByKey, stateByIbge, yearMonth) {
  const [year, month] = [yearMonth.slice(0, 4), yearMonth.slice(4, 6)];
  const url = `https://dados.anvisa.gov.br/dados/SNGPC/Industrializados/EDA_Industrializados_${year}${month}.csv`;

  let res;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(120000) });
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

  try {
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
  } catch (e) {
    console.log(`  [${yearMonth}] Erro durante streaming: ${e.message} — ${rows} linhas lidas até aqui`);
    if (agg.size === 0) return false;
    console.log(`  [${yearMonth}] Usando ${agg.size} registros parciais…`);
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

  let months;
  if (explicitMonths.length > 0) {
    months = explicitMonths;
    console.log(`Meses explícitos: ${months.join(", ")}`);
  } else {
    console.log("Auto-descobrindo meses disponíveis no ANVISA…");
    const discovered = await discoverAvailableMonths();
    if (!discovered || discovered.length === 0) {
      console.error("Não foi possível descobrir meses disponíveis. Passe-os explicitamente: node scripts/import-sngpc-history.mjs 202601 202602 ...");
      process.exit(1);
    }
    months = discovered;
    console.log(`Meses descobertos (${months.length}): ${months[0]}…${months[months.length - 1]}`);
  }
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

  if (ok > 0) {
    // Corrige valores impossíveis (erros de digitação na fonte) antes de qualquer alerta.
    {
      const dir = path.dirname(fileURLToPath(import.meta.url));
      const res = spawnSync(process.execPath, [path.join(dir, "clean-sngpc-outliers.mjs")], {
        stdio: "inherit",
        env: process.env,
      });
      if (res.status !== 0) console.error("✗ clean-sngpc-outliers.mjs falhou; rode manualmente.");
    }
  }

  // Só gera alertas uma vez no final (não a cada mês importado).
  if (ok === 0 || args.includes("--skip-alerts")) {
    if (args.includes("--skip-alerts")) console.log("--skip-alerts: pulando geração de alertas.");
    return;
  }
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  for (const step of [
    { label: "Alertas de spike/drop", file: "generate-alerts.mjs" },
    { label: "Ruptura provável (PDV)", file: "detect-stockouts.mjs" },
  ]) {
    console.log(`\n→ ${step.label} (${step.file})`);
    const res = spawnSync(process.execPath, [path.join(scriptDir, step.file)], {
      stdio: "inherit",
      env: process.env,
    });
    if (res.status !== 0) {
      console.error(`✗ ${step.file} falhou (exit ${res.status}). Rode manualmente para depurar.`);
    }
  }
}

main().catch(e => { console.error(e); process.exit(1); });
