import { protectedProcedure, router } from "../_core/trpc";

export const dashboardRouter = router({
  summary: protectedProcedure.query(async ({ ctx }) => {
    // TODO: agregar métricas reais do banco
    return {
      totalMedications: 0,
      totalPharmacies: 0,
      activeAlerts: 0,
      lastUpdate: null as string | null,
    };
  }),
});
