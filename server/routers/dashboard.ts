import { count, sql } from "drizzle-orm";
import { authenticatedProcedure, router } from "../_core/trpc";

export const dashboardRouter = router({
  summary: authenticatedProcedure.query(async () => {
    const { getAppBundle } = await import("../appDb");
    const { db, medications, pharmacies, alerts } = await getAppBundle();

    const [[medCount], [pharmCount], [alertCount]] = await Promise.all([
      db.select({ total: count() }).from(medications),
      db.select({ total: count() }).from(pharmacies),
      db.select({ total: count() }).from(alerts),
    ]);

    return {
      totalMedications: medCount.total,
      totalPharmacies: pharmCount.total,
      activeAlerts: alertCount.total,
      lastUpdate: new Date().toISOString(),
    };
  }),

  topCategories: authenticatedProcedure.query(async () => {
    const { getAppBundle } = await import("../appDb");
    const { db, medications } = await getAppBundle();
    const rows = await db
      .select({
        category: medications.category,
        total: count(),
      })
      .from(medications)
      .groupBy(medications.category)
      .orderBy(sql`count(*) DESC`)
      .limit(10);
    return rows.filter((r: { category: string | null }) => r.category);
  }),

  topManufacturers: authenticatedProcedure.query(async () => {
    const { getAppBundle } = await import("../appDb");
    const { db, medications } = await getAppBundle();
    const rows = await db
      .select({
        manufacturer: medications.manufacturer,
        total: count(),
      })
      .from(medications)
      .groupBy(medications.manufacturer)
      .orderBy(sql`count(*) DESC`)
      .limit(10);
    return rows;
  }),
});
