import { z } from "zod";
import { eq, ilike, and, count, sql } from "drizzle-orm";
import { authenticatedProcedure, router } from "../_core/trpc";
import { medications } from "../../drizzle-pg/schema";
import { getPgDb } from "../db-pg";
import { medicationSearchWhere } from "../medicationSearch";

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
            pmcIcms0: medications.pmcIcms0,
            pmcIcmsMax: medications.pmcIcmsMax,
            regimenPreco: medications.regimenPreco,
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
