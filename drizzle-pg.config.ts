import type { Config } from "drizzle-kit";

export default {
  schema: "./drizzle-pg/schema.ts",
  out: "./drizzle-pg/migrations",
  driver: "pg",
  dbCredentials: {
    connectionString: process.env.PG_DATABASE_URL ?? "",
  },
} satisfies Config;
