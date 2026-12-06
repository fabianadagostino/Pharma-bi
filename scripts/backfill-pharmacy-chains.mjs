#!/usr/bin/env node
/**
 * Popula `chains` e `pharmacies.chainId` a partir da raiz CNPJ (8 dígitos).
 * Porte: large ≥50 lojas, regional ≥10, independent &lt;10.
 *
 * Uso: PG_DATABASE_URL=... node scripts/backfill-pharmacy-chains.mjs
 */
import "dotenv/config";
import pg from "pg";

const connectionString = process.env.PG_DATABASE_URL ?? process.env.DATABASE_URL;
if (!connectionString) {
  console.error("PG_DATABASE_URL não definida");
  process.exit(1);
}

function digitsOnly(value) {
  return String(value ?? "").replace(/\D/g, "");
}

function cnpjRoot(cnpj) {
  const d = digitsOnly(cnpj);
  if (d.length < 8) return d.padStart(8, "0");
  return d.slice(0, 8);
}

function tierFromCount(n) {
  if (n >= 50) return "large";
  if (n >= 10) return "regional";
  return "independent";
}

async function main() {
  const client = new pg.Client({ connectionString });
  await client.connect();

  const { rows } = await client.query(`SELECT id, cnpj, name FROM pharmacies`);
  const byRoot = new Map();
  for (const row of rows) {
    const root = cnpjRoot(row.cnpj);
    if (!byRoot.has(root)) {
      byRoot.set(root, { ids: [], names: new Map() });
    }
    const g = byRoot.get(root);
    g.ids.push(row.id);
    const nm = (row.name ?? "").trim() || `Rede ${root}`;
    g.names.set(nm, (g.names.get(nm) ?? 0) + 1);
  }

  let chainsUpserted = 0;
  let pharmaciesLinked = 0;

  await client.query("BEGIN");
  try {
    for (const [root, g] of byRoot) {
      let bestName = `Rede ${root}`;
      let bestCount = 0;
      for (const [nm, cnt] of g.names) {
        if (cnt > bestCount) {
          bestCount = cnt;
          bestName = nm;
        }
      }
      const tier = tierFromCount(g.ids.length);

      const existing = await client.query(
        `SELECT id FROM chains WHERE "cnpjRoot" = $1 LIMIT 1`,
        [root],
      );
      let chainId;
      if (existing.rows[0]) {
        chainId = existing.rows[0].id;
        await client.query(
          `UPDATE chains SET name = $1, tier = $2 WHERE id = $3`,
          [bestName, tier, chainId],
        );
      } else {
        const inserted = await client.query(
          `INSERT INTO chains (name, "cnpjRoot", tier) VALUES ($1, $2, $3) RETURNING id`,
          [bestName, root, tier],
        );
        chainId = inserted.rows[0].id;
      }
      chainsUpserted += 1;

      const upd = await client.query(
        `UPDATE pharmacies SET "chainId" = $1 WHERE id = ANY($2::int[])`,
        [chainId, g.ids],
      );
      pharmaciesLinked += upd.rowCount ?? 0;
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }

  console.log(
    `Chains: ${chainsUpserted} redes · Farmácias ligadas: ${pharmaciesLinked}/${rows.length}`,
  );
  await client.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
