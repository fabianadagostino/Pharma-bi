/**
 * Preenche "pmcIcms0" e "pmcIcmsMax" a partir da lista PMC da CMED, ligando pelo código GGREM,
 * sem apagar a tabela medications (o import completo recria os ids).
 * Uso: node --env-file=.env scripts/backfill-pmc-impostos.mjs <lista_pmc.xlsx>
 */
import XLSX from "xlsx";
import pg from "pg";

const file = process.argv[2];
if (!file) { console.error("Uso: node scripts/backfill-pmc-impostos.mjs <lista_pmc.xlsx>"); process.exit(1); }

const rows = XLSX.utils.sheet_to_json(XLSX.readFile(file).Sheets["Lista PMC"], { header: 1 });
const EXPECTED = { 3: "CÓDIGO GGREM", 39: "PMC Sem Impostos", 40: "PMC 0 %", 63: "PMC 23 %" };
for (const [i, name] of Object.entries(EXPECTED)) {
  const got = String(rows[0][i] ?? "").replace(/\s+/g, " ").trim();
  if (got !== name) { console.error(`Coluna ${i}: esperado "${name}", arquivo tem "${got}"`); process.exit(1); }
}
const num = (v) => { const n = parseFloat(String(v ?? "").trim().replace(",", ".")); return isNaN(n) ? null : n.toFixed(2); };

const data = rows.slice(1).filter((r) => r[3]).map((r) => [String(r[3]).trim(), num(r[39]), num(r[40]), num(r[63])]);
const client = new pg.Client({ connectionString: process.env.PG_DATABASE_URL });
await client.connect();
let updated = 0, pmcDiff = 0;
for (let i = 0; i < data.length; i += 1000) {
  const chunk = data.slice(i, i + 1000);
  const res = await client.query(
    `UPDATE medications m SET "pmcIcms0" = v.p0::numeric, "pmcIcmsMax" = v.pmax::numeric
     FROM unnest($1::text[], $2::text[], $3::text[], $4::text[]) AS v(ggrem, semimp, p0, pmax)
     WHERE m."ggremCode" = v.ggrem
     RETURNING (m."cmedPmc" IS DISTINCT FROM v.semimp::numeric) AS diff`,
    [chunk.map((r) => r[0]), chunk.map((r) => r[1]), chunk.map((r) => r[2]), chunk.map((r) => r[3])],
  );
  updated += res.rowCount;
  pmcDiff += res.rows.filter((r) => r.diff).length;
}
console.log(`${data.length} linhas no arquivo · ${updated} medicamentos atualizados · ${pmcDiff} com PMC sem impostos diferente do arquivo`);
await client.end();
