import { router } from "./_core/trpc";
import { authRouter } from "./routers/auth";
import { dashboardRouter } from "./routers/dashboard";
import { medicationsRouter } from "./routers/medications";
import { alertsRouter } from "./routers/alerts";
import { mapRouter } from "./routers/map";
import { marketRouter } from "./routers/market";
import { pricingRouter } from "./routers/pricing";
import { userRouter } from "./routers/user";
import { adminRouter } from "./routers/admin";

export const appRouter = router({
  auth: authRouter,
  dashboard: dashboardRouter,
  medications: medicationsRouter,
  map: mapRouter,
  market: marketRouter,
  alerts: alertsRouter,
  pricing: pricingRouter,
  user: userRouter,
  admin: adminRouter,
});

export type AppRouter = typeof appRouter;
