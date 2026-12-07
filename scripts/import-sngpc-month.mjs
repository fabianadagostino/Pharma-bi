#!/usr/bin/env node
/**
 * Agrega vendas SNGPC (industrializados) por município + princípio ativo → sngpcData.
 *
 * Uso:
 *   node scripts/import-sngpc-month.mjs 202611
 *   node scripts/import-sngpc-month.mjs 202611 --ingredient SERTRALINA   # filtro (mais rápido)
 */
import "dotenv/config";
import pg from "pg";
import { parse } from "csv-parse";
import { Readable, Transform } from "stream";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const yearMonth = process.argv[2];
if (!yearMonth || !/^\d{6}$/.test(yearMonth)) {
  console.error("Uso: node scripts/import-sngpc-month.mjs YYYYMM [--ingredient TOKEN]");
  process.exit(1);
}

const ingredientFilter = (() => {
  const i = process.argv.indexOf("--ingredient");
  return i >= 0 ? String(process.argv[i + 1] ?? "").toUpperCase() : null;
})();

const skipAlerts = process.argv.includes("--skip-alerts");

const [year, month] = [yearMonth.slice(0, 4), yearMonth.slice(4, 6)];
const url = `https://dados.anvisa.gov.br/dados/SNGPC/Industrializados/EDA_Industrializados_${year}${month}.csv`;

const connectionString = process.env.PG_DATABASE_URL ?? process.env.DATABASE_URL;
if (!connectionString) {
  console.error("PG_DATABASE_URL não definida");
  process.exit(1);
}

function normalizeText(v) {
  return String(v ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toUpperCase()
    .trim();
}

/** Nome de município no CSV SNGPC (latin1) → chave compatível com IBGE. */
function normalizeCityName(raw) {
  return normalizeText(raw)
    .replace(/\uFFFD/g, "")
    .replace(/GOINIA/g, "GOIANIA");
}

function parseQty(v) {
  const s = String(v ?? "").replace(",", ".").trim();
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

async function main() {
  const client = new pg.Client({ connectionString });
  await client.connect();

  const munRes = await client.query(`SELECT "ibgeCode", state, name FROM municipalities`);
  const munByKey = new Map();
  const stateByIbge = new Map();
  for (const row of munRes.rows) {
    const key = `${row.state}|${normalizeText(row.name)}`;
    munByKey.set(key, row.ibgeCode);
    stateByIbge.set(row.ibgeCode, row.state);
  }

  console.log(`Baixando e agregando ${url} ...`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`SNGPC download falhou: ${res.status}`);

  const agg = new Map();
  let rows = 0;
  let unmatchedCities = 0;

  const latin1Decode = new Transform({
    transform(chunk, _enc, cb) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      cb(null, buf.toString("latin1"));
    },
  });

  const parser = Readable.fromWeb(res.body)
    .pipe(latin1Decode)
    .pipe(
    parse({
      delimiter: ";",
      columns: true,
      bom: true,
      relax_quotes: true,
      skip_empty_lines: true,
    }),
  );

  for await (const row of parser) {
    rows += 1;
    const active = normalizeText(row.DS_PRINCIPIO_ATIVO);
    if (!active) continue;
    if (ingredientFilter && !active.includes(ingredientFilter)) continue;

    const uf = String(row.SG_UF_VENDA ?? "").toUpperCase();
    const cityName = normalizeCityName(row.NO_MUNICIPIO_VENDA);
    const cityIbge = munByKey.get(`${uf}|${cityName}`);
    if (!cityIbge) {
      unmatchedCities += 1;
      continue;
    }

    const qty = parseQty(row.QT_VENDIDA);
    if (qty <= 0) continue;

    const key = `${cityIbge}|${active}`;
    agg.set(key, (agg.get(key) ?? 0) + qty);

    if (rows % 500000 === 0) process.stdout.write(`\r  ${rows.toLocaleString("pt-BR")} linhas…`);
  }

  console.log(`\nChaves agregadas: ${agg.size.toLocaleString("pt-BR")}`);
  await client.query(`DELETE FROM "sngpcData" WHERE "yearMonth" = $1`, [yearMonth]);

  const entries = [...agg.entries()];
  const BATCH = 300;
  for (let i = 0; i < entries.length; i += BATCH) {
    const batch = entries.slice(i, i + BATCH);
    const values = [];
    const placeholders = [];
    let idx = 1;
    for (const [key, totalUnits] of batch) {
      const [cityIbge, activeIngredient] = key.split("|");
      const uf = stateByIbge.get(cityIbge) ?? "XX";
      values.push(yearMonth, cityIbge, uf, activeIngredient, totalUnits, "anvisa-sngpc");
      placeholders.push(
        `($${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++})`,
      );
    }
    await client.query(
      `INSERT INTO "sngpcData" ("yearMonth", "cityIbge", state, "activeIngredient", "totalUnits", source)
       VALUES ${placeholders.join(", ")}`,
      values,
    );
  }

  console.log(
    `Lidas ${rows} linhas CSV; ${unmatchedCities} linhas sem município IBGE; ${entries.length} agregados inseridos.`,
  );
  console.log(`Importado ${yearMonth}: ${entries.length} agregados municipais.`);
  await client.end();

  // Corrige valores impossíveis (erros de digitação na fonte) antes de qualquer alerta.
  {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    const res = spawnSync(process.execPath, [path.join(dir, "clean-sngpc-outliers.mjs")], {
      stdio: "inherit",
      env: process.env,
    });
    if (res.status !== 0) console.error("✗ clean-sngpc-outliers.mjs falhou; rode manualmente.");
  }

  // Encadeia geradores de alertas (spike/drop + ruptura provável).
  // Pulamos quando o import foi filtrado (--ingredient) ou quando o usuário pediu --skip-alerts,
  // porque alertas dependem de uma visão completa do mês para comparar com o histórico.
  if (skipAlerts) {
    console.log("--skip-alerts: pulando geração de alertas.");
    return;
  }
  if (ingredientFilter) {
    console.log(`Import parcial (ingrediente=${ingredientFilter}): pulando geração de alertas. Rode manualmente após import completo:`);
    console.log("  node scripts/generate-alerts.mjs");
    console.log("  node scripts/detect-stockouts.mjs");
    return;
  }

  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const chain = [
    { label: "Alertas de spike/drop", file: "generate-alerts.mjs" },
    { label: "Ruptura provável (PDV)", file: "detect-stockouts.mjs" },
  ];
  for (const step of chain) {
    console.log(`\n→ ${step.label} (${step.file})`);
    const res = spawnSync(process.execPath, [path.join(scriptDir, step.file)], {
      stdio: "inherit",
      env: process.env,
    });
    if (res.status !== 0) {
      console.error(`✗ ${step.file} falhou (exit ${res.status}). Import permaneceu salvo; rode o script manualmente para depurar.`);
      // Não interrompemos a cadeia — o próximo pode ainda ter valor.
    }
  }
}

main().catch((err) => {
  console.error("Erro:", err);
  process.exit(1);
});