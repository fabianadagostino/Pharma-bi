import { z } from "zod";
import { sql, eq, ilike, or, count } from "drizzle-orm";
import { authenticatedProcedure, router } from "../_core/trpc";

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
      const { getAppBundle } = await import("../appDb");
      const { db, medications } = await getAppBundle();
      const input = rawInput ?? { limit: 50, offset: 0 };

      const conditions: ReturnType<typeof eq>[] = [];

      if (input.search) {
        const term = `%${input.search}%`;
        conditions.push(
          or(
            ilike(medications.name, term),
            ilike(medications.activeIngredient, term),
            ilike(medications.manufacturer, term),
            ilike(medications.ean, term),
          )!
        );
      }
      if (input.category) {
        conditions.push(eq(medications.category, input.category));
      }
      if (input.manufacturer) {
        conditions.push(ilike(medications.manufacturer, `%${input.manufacturer}%`));
      }
      if (input.isControlled !== undefined) {
        conditions.push(eq(medications.isControlled, input.isControlled));
      }

      const where = conditions.length > 0
        ? sql`${sql.join(conditions.map((c: ReturnType<typeof eq>) => sql`(${c})`), sql` AND `)}`
        : undefined;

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
      const { getAppBundle } = await import("../appDb");
      const { db, medications } = await getAppBundle();
      const [med] = await db
        .select()
        .from(medications)
        .where(eq(medications.id, input.id))
        .limit(1);
      return med ?? null;
    }),

  categories: authenticatedProcedure.query(async () => {
    const { getAppBundle } = await import("../appDb");
    const { db, medications } = await getAppBundle();
    const rows = await db
      .select({
        category: medications.category,
        total: count(),
      })
      .from(medications)
      .groupBy(medications.category)
      .orderBy(sql`count(*) DESC`);
    return rows.filter((r: { category: string | null }) => r.category);
  }),

  manufacturers: authenticatedProcedure
    .input(z.object({ search: z.string().optional(), limit: z.number().default(20) }).optional())
    .query(async ({ input: rawInput }) => {
      const { getAppBundle } = await import("../appDb");
      const { db, medications } = await getAppBundle();
      const input = rawInput ?? { limit: 20 };
      const where = input.search
        ? ilike(medications.manufacturer, `%${input.search}%`)
        : undefined;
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
