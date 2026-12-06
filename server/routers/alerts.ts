import { z } from "zod";
import { authenticatedProcedure, router } from "../_core/trpc";

export const alertsRouter = router({
  list: authenticatedProcedure
    .input(
      z.object({
        type: z.enum(["stockout_predicted", "demand_spike", "demand_drop", "competitor_gain", "price_change"]).optional(),
        acknowledged: z.boolean().optional(),
        limit: z.number().min(1).max(100).default(50),
      }).optional(),
    )
    .query(async ({ input }) => {
      // TODO: implementar consulta real
      return { items: [], total: 0 };
    }),

  acknowledge: authenticatedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input }) => {
      // TODO: implementar
      return { ok: true };
    }),
});
