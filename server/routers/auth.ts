import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { publicProcedure, protectedProcedure, router } from "../_core/trpc";
import { hashPassword, verifyPassword, isPasswordLongEnough } from "../_core/password";
import { issueSession, formatAuthUser } from "../_core/authSession";
import { validateCsrfRequest } from "../_core/csrf";
import { COOKIE_NAME } from "../../shared/const";
import { passwordTooShortMessage } from "../../shared/passwordPolicy";

export const authRouter = router({
  me: publicProcedure.query(async ({ ctx }) => {
    if (!ctx.user) return null;
    return formatAuthUser(ctx.user);
  }),

  register: publicProcedure
    .input(
      z.object({
        name: z.string().min(1, "Nome é obrigatório"),
        email: z.string().email("E-mail inválido"),
        password: z.string().min(8, passwordTooShortMessage()),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      const csrf = validateCsrfRequest(ctx.req);
      if (!csrf.ok) throw new TRPCError({ code: "FORBIDDEN", message: csrf.error });

      if (!isPasswordLongEnough(input.password)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: passwordTooShortMessage() });
      }

      const { getAuthDb } = await import("../appDb");
      const { db, users } = await getAuthDb();

      const existing = await db.select().from(users).where(eq(users.email, input.email.toLowerCase())).limit(1);
      if (existing.length > 0) {
        throw new TRPCError({ code: "CONFLICT", message: "E-mail já cadastrado." });
      }

      const [newUser] = await db.insert(users).values({
        openId: nanoid(),
        name: input.name.trim(),
        email: input.email.toLowerCase().trim(),
        passwordHash: hashPassword(input.password),
        role: "user",
        plan: "free",
      }).returning();

      return issueSession(ctx.req, ctx.res, newUser);
    }),

  login: publicProcedure
    .input(
      z.object({
        email: z.string().email(),
        password: z.string().min(1),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      const csrf = validateCsrfRequest(ctx.req);
      if (!csrf.ok) throw new TRPCError({ code: "FORBIDDEN", message: csrf.error });

      const { getAuthDb } = await import("../appDb");
      const { db, users } = await getAuthDb();

      const [user] = await db.select().from(users).where(eq(users.email, input.email.toLowerCase())).limit(1);
      if (!user || !user.passwordHash) {
        throw new TRPCError({ code: "UNAUTHORIZED", message: "E-mail ou senha incorretos." });
      }

      if (!verifyPassword(input.password, user.passwordHash)) {
        throw new TRPCError({ code: "UNAUTHORIZED", message: "E-mail ou senha incorretos." });
      }

      await db.update(users).set({ lastSignedIn: new Date().toISOString() }).where(eq(users.id, user.id));

      return issueSession(ctx.req, ctx.res, user);
    }),

  logout: protectedProcedure.mutation(async ({ ctx }) => {
    const csrf = validateCsrfRequest(ctx.req);
    if (!csrf.ok) throw new TRPCError({ code: "FORBIDDEN", message: csrf.error });

    ctx.res.clearCookie(COOKIE_NAME, { path: "/" });
    return { ok: true };
  }),
});
