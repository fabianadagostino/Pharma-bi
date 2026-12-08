#!/usr/bin/env node
/**
 * Importa a tabela CMED (PMC) da ANVISA para a tabela medications do Postgres.
 * Uso: PG_DATABASE_URL=... node scripts/import-cmed.mjs <caminho-do-xlsx>
 */
import "dotenv/config";
import pg from "pg";
import XLSX from "xlsx";
import path from "path";

const filePath = process.argv[2];
if (!filePath) {
  console.error("Uso: node scripts/import-cmed.mjs <lista_pmc.xlsx>");
  process.exit(1);
}

const connectionString = process.env.PG_DATABASE_URL ?? process.env.DATABASE_URL;
if (!connectionString) {
  console.error("PG_DATABASE_URL não definida");
  process.exit(1);
}

const wb = XLSX.readFile(path.resolve(filePath));
const ws = wb.Sheets["Lista PMC"];
if (!ws) {
  console.error("Sheet 'Lista PMC' não encontrada no arquivo");
  process.exit(1);
}

const rows = XLSX.utils.sheet_to_json(ws, { header: 1, range: 0 });
const dataRows = rows.slice(1).filter((r) => r[0]); // skip header, skip empty

// Os índices de coluna abaixo dependem do layout da lista. Falha cedo se mudar.
const EXPECTED = { 13: "PF Sem Impostos", 39: "PMC Sem Impostos", 40: "PMC 0 %", 63: "PMC 23 %" };
for (const [i, name] of Object.entries(EXPECTED)) {
  const got = String(rows[0][i] ?? "").replace(/\s+/g, " ").trim();
  if (got !== name) {
    console.error(`Coluna ${i}: esperado "${name}", arquivo tem "${got}". Layout da CMED mudou; ajuste os índices.`);
    process.exit(1);
  }
}

console.log(`Lidas ${dataRows.length} linhas da CMED`);

function clean(val) {
  if (val == null) return null;
  const s = String(val).trim();
  return s === "-" || s === "- (*)" || s === "" ? null : s;
}

function cleanEan(val) {
  const s = clean(val);
  if (!s) return null;
  return s.replace(/\s+/g, "").replace(/-/g, "");
}

function parseDecimal(val) {
  if (val == null) return null;
  const s = String(val).trim().replace(",", ".");
  const n = parseFloat(s);
  return isNaN(n) ? null : n.toFixed(2);
}

function mapCategory(tipoProduto) {
  const s = clean(tipoProduto);
  if (!s) return null;
  const map = {
    Genérico: "generic",
    Similar: "similar",
    Novo: "new",
    Biológico: "biological",
    Específico: "specific",
    Fitoterápico: "phytotherapic",
    Radiofármaco: "radiopharmaceutical",
    "Produto de Terapia Avançada": "advanced_therapy",
  };
  return map[s] || s.toLowerCase();
}

function isControlled(tarja) {
  const s = clean(tarja);
  if (!s) return false;
  return s.includes("Preta") || s.includes("restrição");
}

const client = new pg.Client({ connectionString });

async function main() {
  await client.connect();

  await client.query("DELETE FROM medications");
  console.log("Tabela medications limpa");

  // Drop unique constraint on ean temporarily — many CMED rows share or lack EAN
  await client.query(`ALTER TABLE medications DROP CONSTRAINT IF EXISTS medications_ean_key`);

  const BATCH_SIZE = 500;
  let inserted = 0;
  let skipped = 0;

  for (let i = 0; i < dataRows.length; i += BATCH_SIZE) {
    const batch = dataRows.slice(i, i + BATCH_SIZE);
    const values = [];
    const placeholders = [];
    let paramIdx = 1;

    for (const row of batch) {
      const ean = cleanEan(row[5]);
      const name = clean(row[8]);
      const activeIngredient = clean(row[0]);
      const manufacturer = clean(row[2]);

      if (!name || !activeIngredient || !manufacturer) {
        skipped++;
        continue;
      }

      const params = [
        ean,
        clean(row[4]),       // anvisaReg (REGISTRO)
        name,
        activeIngredient,
        clean(row[9]),       // presentation (APRESENTAÇÃO)
        manufacturer,
        mapCategory(row[11]),
        null,                // atcCode
        clean(row[10]),      // therapeuticClass (CLASSE TERAPÊUTICA)
        parseDecimal(row[39]), // cmedPmc (PMC Sem Impostos)
        isControlled(row[72]),
        clean(row[3]),       // ggremCode
        clean(row[11]),      // tpiProduto (tipo original)
        clean(row[12]),      // regimenPreco
        clean(row[72]),      // tarja
        clean(row[65]) === "Sim", // hospitalRestriction
        clean(row[1]),       // labCnpj
        parseDecimal(row[13]), // pfSemImpostos
        parseDecimal(row[39]), // pmcSemImpostos
        parseDecimal(row[40]), // pmcIcms0 (PMC 0 %: com PIS/COFINS, ICMS 0%)
        parseDecimal(row[63]), // pmcIcmsMax (PMC 23 %: maior alíquota de ICMS da lista)
      ];

      const ph = params.map(() => `$${paramIdx++}`).join(", ");
      placeholders.push(`(${ph})`);
      values.push(...params);
    }

    if (placeholders.length === 0) continue;

    const sql = `
      INSERT INTO medications (
        "ean", "anvisaReg", "name", "activeIngredient", "presentation",
        "manufacturer", "category", "atcCode", "therapeuticClass", "cmedPmc",
        "isControlled", "ggremCode", "tpiProduto", "regimenPreco", "tarja",
        "hospitalRestriction", "labCnpj", "pfSemImpostos", "pmcSemImpostos",
        "pmcIcms0", "pmcIcmsMax"
      ) VALUES ${placeholders.join(", ")}
    `;

    await client.query(sql, values);
    inserted += placeholders.length;
    if ((i / BATCH_SIZE) % 10 === 0) {
      process.stdout.write(`\r  ${inserted} inseridos...`);
    }
  }

  // Recria índice no EAN (não unique — existem duplicatas legítimas)
  await client.query(`CREATE INDEX IF NOT EXISTS medications_ean_idx ON medications ("ean")`);


  console.log(`\nImportação concluída: ${inserted} medicamentos inseridos, ${skipped} linhas ignoradas`);
  await client.end();
}

main().catch((err) => {
  console.error("Erro:", err);
  process.exit(1);
});
