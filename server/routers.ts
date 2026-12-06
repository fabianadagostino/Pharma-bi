import { router } from "./_core/trpc";
import { authRouter } from "./routers/auth";
import { dashboardRouter } from "./routers/dashboard";
import { medicationsRouter } from "./routers/medications";
import { alertsRouter } from "./routers/alerts";

export const appRouter = router({
  auth: authRouter,
  dashboard: dashboardRouter,
  medications: medicationsRouter,
  alerts: alertsRouter,
});

export type AppRouter = typeof appRouter;
