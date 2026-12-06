import { NOT_ADMIN_ERR_MSG, UNAUTHED_ERR_MSG } from "@shared/const";
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import type { TrpcContext } from "./context";
import { logger } from "./logger";
import { canAccessProfessionalPlan, canAccessStarterPlan } from "../../shared/subscriptionPlans";

const PROFESSIONAL_FORBIDDEN_MSG = "Disponível no plano Professional";
const STARTER_FORBIDDEN_MSG = "Disponível no plano Starter";

const t = initTRPC.context<TrpcContext>().create({
  transformer: superjson,
  errorFormatter({ shape, error, ctx }) {
    const log = (ctx as TrpcContext | undefined)?.log ?? logger;
    try {
      const errorData = (error as any)?.data;
      let zodError: any = null;
      if (error.cause && typeof error.cause === "object" && "issues" in error.cause) {
        zodError = error.cause;
      } else if (errorData && typeof errorData === "object" && "zodError" in errorData) {
        zodError = (errorData as any).zodError;
      }
      if (zodError && Array.isArray(zodError.issues) && zodError.issues.length > 0) {
        const firstIssue = zodError.issues[0];
        const pathArr = Array.isArray(firstIssue.path) ? firstIssue.path : [firstIssue.path];
        const pathStr = pathArr.filter(Boolean).map((p: any) => String(p)).join(".");
        let msg = firstIssue.message ? String(firstIssue.message) : "inválido";
        if (msg === "Required" || msg === "required") msg = "obrigatório";
        const message = pathStr ? `${pathStr}: ${msg}` : `Dados inválidos. ${msg}`;
        return {
          ...shape,
          message,
          data: {
            code: shape.data?.code || "BAD_REQUEST",
            httpStatus: shape.data?.httpStatus || 400,
            path: shape.data?.path,
          },
        };
      }
    } catch (e) {
      log.error({ err: e }, "[tRPC] Erro ao formatar erro");
    }
    const code = shape.data?.code || error.code || "INTERNAL_SERVER_ERROR";
    const isServerError = code === "INTERNAL_SERVER_ERROR";
    return {
      ...shape,
      message:
        isServerError && process.env.NODE_ENV === "production"
          ? "Erro interno. Tente novamente."
          : String(shape.message || error.message || "Unknown error"),
      data: { ...shape.data, code: shape.data?.code || "INTERNAL_SERVER_ERROR" },
    };
  },
});

export const router = t.router;
export const publicProcedure = t.procedure;

const requireUser = t.middleware(async opts => {
  const { ctx, next } = opts;
  if (!ctx.user) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
  }
  return next({ ctx: { ...ctx, user: ctx.user } });
});

const requireVerifiedUser = t.middleware(async opts => {
  const { ctx, next } = opts;
  if (!ctx.user) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
  }
  if (!ctx.user.emailVerifiedAt && ctx.user.role !== "admin") {
    throw new TRPCError({ code: "FORBIDDEN", message: "EMAIL_NOT_VERIFIED" });
  }
  return next({ ctx: { ...ctx, user: ctx.user as NonNullable<typeof ctx.user> } });
});

export const authenticatedProcedure = t.procedure.use(requireUser);
export const protectedProcedure = t.procedure.use(requireVerifiedUser);

export const starterProcedure = t.procedure.use(requireVerifiedUser).use(
  t.middleware(async opts => {
    const { ctx, next } = opts;
    if (!canAccessStarterPlan(ctx.user)) {
      throw new TRPCError({ code: "FORBIDDEN", message: STARTER_FORBIDDEN_MSG });
    }
    return next({ ctx });
  }),
);

export const professionalProcedure = t.procedure.use(requireVerifiedUser).use(
  t.middleware(async opts => {
    const { ctx, next } = opts;
    if (!canAccessProfessionalPlan(ctx.user)) {
      throw new TRPCError({ code: "FORBIDDEN", message: PROFESSIONAL_FORBIDDEN_MSG });
    }
    return next({ ctx });
  }),
);

export const adminProcedure = t.procedure.use(
  t.middleware(async opts => {
    const { ctx, next } = opts;
    if (!ctx.user || ctx.user.role !== "admin") {
      throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
    }
    return next({ ctx: { ...ctx, user: ctx.user } });
  }),
);
