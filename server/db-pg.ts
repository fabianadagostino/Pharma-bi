import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "../drizzle-pg/schema";

let _pgPool: pg.Pool | null = null;

function getPgPool(): pg.Pool {
  if (!_pgPool) {
    const connectionString = process.env.PG_DATABASE_URL ?? process.env.DATABASE_URL;
    if (!connectionString) throw new Error("PG_DATABASE_URL não definida");
    _pgPool = new pg.Pool({ connectionString, max: 10 });
    _pgPool.on("error", (err) => {
      console.warn("[db-pg] conexão ociosa encerrada pelo servidor:", err.message);
    });
  }
  return _pgPool;
}

export function getPgDb() {
  return drizzle(getPgPool(), { schema });
}

export async function withPgClient<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await getPgPool().connect();
  try {
    return await fn(client);
  } finally {
    client.release();
  }
}

export async function queryPg<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  values?: unknown[],
): Promise<pg.QueryResult<T>> {
  return getPgPool().query<T>(text, values);
}

export async function closePgDb(): Promise<void> {
  if (!_pgPool) return;
  const pool = _pgPool;
  _pgPool = null;
  await pool.end();
}

export type PgDb = ReturnType<typeof getPgDb>;
