import { z } from "zod";
import { protectedProcedure, adminProcedure, router } from "../_core/trpc";

export const medicationsRouter = router({
  list: protectedProcedure
    .input(
      z.object({
        search: z.string().optional(),
        category: z.enum(["reference", "generic", "similar", "biological", "new"]).optional(),
        limit: z.number().min(1).max(100).default(50),
        offset: z.number().min(0).default(0),
      }).optional(),
    )
    .query(async ({ input }) => {
      // TODO: implementar consulta real
      return { items: [], total: 0 };
    }),

  byId: protectedProcedure
    .input(z.object({ id: z.number() }))
    .query(async ({ input }) => {
      // TODO: implementar
      return null;
    }),
});
