import { z } from "zod";
import { eq } from "drizzle-orm";
import { authenticatedProcedure, router } from "../_core/trpc";
import { users } from "../../drizzle-pg/schema";
import { getPgDb } from "../db-pg";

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
});
