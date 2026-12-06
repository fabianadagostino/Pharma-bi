import { z } from "zod";
import { eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { authenticatedProcedure, router } from "../_core/trpc";
import { users } from "../../drizzle-pg/schema";
import { getPgDb } from "../db-pg";
import { hashPassword, verifyPassword, isPasswordLongEnough } from "../_core/password";
import { passwordTooShortMessage } from "../../shared/passwordPolicy";

export const userRouter = router({
  /** Perfil do usuário autenticado. */
  me: authenticatedProcedure.query(async ({ ctx }) => {
    const db = getPgDb();
    const [user] = await db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
        plan: users.plan,
        planExpiresAt: users.planExpiresAt,
        emailOptOut: users.emailOptOut,
        createdAt: users.createdAt,
        lastSignedIn: users.lastSignedIn,
      })
      .from(users)
      .where(eq(users.id, ctx.user.id))
      .limit(1);

    return user ?? null;
  }),

  /** Altera senha do usuário autenticado. */
  changePassword: authenticatedProcedure
    .input(
      z.object({
        currentPassword: z.string().min(1),
        newPassword: z.string().min(8, passwordTooShortMessage()),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      const db = getPgDb();
      const [user] = await db
        .select({ passwordHash: users.passwordHash })
        .from(users)
        .where(eq(users.id, ctx.user.id))
        .limit(1);

      if (!user?.passwordHash) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Conta sem senha definida." });
      }
      if (!verifyPassword(input.currentPassword, user.passwordHash)) {
        throw new TRPCError({ code: "UNAUTHORIZED", message: "Senha atual incorreta." });
      }
      if (!isPasswordLongEnough(input.newPassword)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: passwordTooShortMessage() });
      }

      await db
        .update(users)
        .set({ passwordHash: hashPassword(input.newPassword), updatedAt: new Date().toISOString() })
        .where(eq(users.id, ctx.user.id));

      return { ok: true };
    }),

  /** Atualiza preferências de notificação. */
  updatePreferences: authenticatedProcedure
    .input(
      z.object({
        emailOptOut: z.boolean().optional(),
        name: z.string().min(1).max(120).optional(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      const db = getPgDb();
      const updates: Partial<typeof users.$inferInsert> = {
        updatedAt: new Date().toISOString(),
      };
      if (input.emailOptOut !== undefined) updates.emailOptOut = input.emailOptOut;
      if (input.name !== undefined) updates.name = input.name;

      await db.update(users).set(updates).where(eq(users.id, ctx.user.id));
      return { ok: true };
    }),

  /** Marca onboarding como concluído. */
  completeOnboarding: authenticatedProcedure.mutation(async ({ ctx }) => {
    const db = getPgDb();
    await db
      .update(users)
      .set({ onboardingCompletedAt: new Date().toISOString(), updatedAt: new Date().toISOString() })
      .where(eq(users.id, ctx.user.id));
    return { ok: true };
  }),
});
