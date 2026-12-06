import { z } from "zod";
import { sql, eq, ilike, or, and, count } from "drizzle-orm";
import { authenticatedProcedure, router } from "../_core/trpc";
import { medications } from "../../drizzle-pg/schema";
import { getPgDb } from "../db-pg";

function escapeIlike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/** Quebra "sertralina 50mg" em tokens que podem cair em colunas diferentes. */
function medicationSearchTokens(raw: string): string[] {
  const normalized = raw
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/(\d+(?:[.,]\d+)?)\s*(mg|mcg|µg|g|ml|ui)\b/gi, "$1 $2");
  return [...new Set(normalized.split(/\s+/).filter((token) => token.length > 0))];
}

function tokenMatches(token: string) {
  if (/^\d+(?:[.,]\d+)?$/.test(token)) {
    const number = token.replace(",", "[.,]");
    const leadingDose = `^\\s*${number}([^0-9]|$)`;
    const doseWithUnit = `(^|[^0-9])${number}\\s*(mg|mcg|µg|g|ml|ui)\\M`;
    const onDose = (column: typeof medications.presentation) =>
      sql`(${column} ~* ${leadingDose} OR ${column} ~* ${doseWithUnit})`;
    const doseMatch = or(
      onDose(medications.name),
      onDose(medications.activeIngredient),
      onDose(medications.presentation),
    );
    if (/^\d{8,}$/.test(token)) {
      return or(doseMatch, ilike(medications.ean, `%${token}%`));
    }
    return doseMatch;
  }

  const pattern = `%${escapeIlike(token)}%`;
  return or(
    ilike(medications.name, pattern),
    ilike(medications.activeIngredient, pattern),
    ilike(medications.presentation, pattern),
    ilike(medications.manufacturer, pattern),
  );
}

function medicationSearchWhere(search: string | undefined) {
  const tokens = medicationSearchTokens(search ?? "");
  if (tokens.length === 0) return undefined;
  return and(...tokens.map((token) => tokenMatches(token)));
}

export const medicationsRouter = router({
  list: authenticatedProcedure
    .input(
      z.object({
        search: z.string().optional(),
        category: z.string().optional(),
        manufacturer: z.string().optional(),
        isControlled: z.boolean().optional(),
        limit: z.number().min(1).max(100).default(50),
        offset: z.number().min(0).default(0),
      }).optional(),
    )
    .query(async ({ input: rawInput }) => {
      const db = getPgDb();
      const input = rawInput ?? { limit: 50, offset: 0 };

      const where = and(
        medicationSearchWhere(input.search),
        input.category ? eq(medications.category, input.category) : undefined,
        input.manufacturer ? ilike(medications.manufacturer, `%${input.manufacturer}%`) : undefined,
        input.isControlled !== undefined ? eq(medications.isControlled, input.isControlled) : undefined,
      );

      const [items, [{ total }]] = await Promise.all([
        db
          .select({
            id: medications.id,
            ean: medications.ean,
            name: medications.name,
            activeIngredient: medications.activeIngredient,
            presentation: medications.presentation,
            manufacturer: medications.manufacturer,
            category: medications.category,
            therapeuticClass: medications.therapeuticClass,
            cmedPmc: medications.cmedPmc,
            isControlled: medications.isControlled,
            tarja: medications.tarja,
          })
          .from(medications)
          .where(where)
          .orderBy(medications.name)
          .limit(input.limit)
          .offset(input.offset),
        db
          .select({ total: count() })
          .from(medications)
          .where(where),
      ]);

      return { items, total };
    }),

  byId: authenticatedProcedure
    .input(z.object({ id: z.number() }))
    .query(async ({ input }) => {
      const db = getPgDb();
      const [med] = await db
        .select()
        .from(medications)
        .where(eq(medications.id, input.id))
        .limit(1);
      return med ?? null;
    }),

  categories: authenticatedProcedure.query(async () => {
    const db = getPgDb();
    const rows = await db
      .select({
        category: medications.category,
        total: count(),
      })
      .from(medications)
      .groupBy(medications.category)
      .orderBy(sql`count(*) DESC`);
    return rows.filter((r) => r.category);
  }),

  manufacturers: authenticatedProcedure
    .input(z.object({ search: z.string().optional(), limit: z.number().default(20) }).optional())
    .query(async ({ input: rawInput }) => {
      const db = getPgDb();
      const input = rawInput ?? { limit: 20 };
      const where = input.search ? ilike(medications.manufacturer, `%${input.search}%`) : undefined;
      const rows = await db
        .select({
          manufacturer: medications.manufacturer,
          total: count(),
        })
        .from(medications)
        .where(where)
        .groupBy(medications.manufacturer)
        .orderBy(sql`count(*) DESC`)
        .limit(input.limit);
      return rows;
    }),
});
