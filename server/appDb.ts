import type { PgDb } from "./db-pg";
import type { users as UsersTable } from "../drizzle-pg/schema";

export async function getAuthDb(): Promise<{ db: PgDb; users: typeof UsersTable }> {
  const { getPgDb } = await import("./db-pg");
  const { users } = await import("../drizzle-pg/schema");
  return { db: getPgDb(), users };
}

let _pgSchemaCache: Record<string, unknown> | null = null;

export async function getAppPgSchema(): Promise<Record<string, any>> {
  if (_pgSchemaCache) return _pgSchemaCache;
  const main = await import("../drizzle-pg/schema");
  _pgSchemaCache = { ...main };
  return _pgSchemaCache;
}

export async function getAppBundle(): Promise<Record<string, any>> {
  const pgSchema = await getAppPgSchema();
  const { getPgDb } = await import("./db-pg");
  return { db: getPgDb(), ...pgSchema };
}
