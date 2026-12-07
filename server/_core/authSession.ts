import type { Request, Response } from "express";
import type { User } from "../../drizzle-pg/schema";
import { passwordVersion } from "./password";

/**
 * Contas que veem o onboarding em toda visita (ex.: para demonstração/testes).
 * ALWAYS_SHOW_ONBOARDING_EMAILS=a@x.com,b@y.com
 */
function alwaysShowsOnboarding(email: string | null | undefined): boolean {
  if (!email) return false;
  const list = (process.env.ALWAYS_SHOW_ONBOARDING_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return list.includes(email.toLowerCase());
}

export function formatAuthUser(user: User) {
  return {
    id: user.id,
    openId: user.openId,
    name: user.name,
    email: user.email,
    role: user.role,
    plan: user.plan ?? "free",
    planExpiresAt: user.planExpiresAt ?? null,
    planSource: user.planSource ?? null,
    emailVerified: user.emailVerifiedAt != null,
    emailOptOut: user.emailOptOut ?? false,
    onboardingCompleted: user.onboardingCompletedAt != null && !alwaysShowsOnboarding(user.email),
  };
}

export async function issueSession(req: Request, res: Response, user: User) {
  const rawSecret = process.env.JWT_SECRET;
  if (!rawSecret) throw new Error("Servidor mal configurado.");

  const { SignJWT } = await import("jose");
  const { getSessionCookieOptions } = await import("./cookies");
  const { COOKIE_NAME, SESSION_TTL_MS, SESSION_TTL_JWT } = await import("../../shared/const");

  const secret = new TextEncoder().encode(rawSecret);
  const token = await new SignJWT({
    sub: user.openId,
    role: user.role,
    pv: passwordVersion(user.passwordHash),
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(SESSION_TTL_JWT)
    .sign(secret);

  const cookieOpts = getSessionCookieOptions(req);
  res.cookie(COOKIE_NAME, token, { ...cookieOpts, maxAge: SESSION_TTL_MS });

  return formatAuthUser(user);
}
