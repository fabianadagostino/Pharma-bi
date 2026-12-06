import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import type { User } from "../../drizzle-pg/schema";
import { eq } from "drizzle-orm";
import { jwtVerify } from "jose";
import { COOKIE_NAME } from "../../shared/const";
import { passwordVersion } from "./password";
import { logger, type Logger } from "./logger";

export type TrpcContext = {
  req: CreateExpressContextOptions["req"];
  res: CreateExpressContextOptions["res"];
  user: User | null;
  log: Logger;
};

const userByRequest = new WeakMap<object, Promise<User | null>>();

export function getUserFromRequest(
  req: CreateExpressContextOptions["req"]
): Promise<User | null> {
  let pending = userByRequest.get(req);
  if (!pending) {
    pending = resolveUserFromRequest(req);
    userByRequest.set(req, pending);
  }
  return pending;
}

async function resolveUserFromRequest(
  req: CreateExpressContextOptions["req"]
): Promise<User | null> {
  try {
    const rawSecret = process.env.JWT_SECRET;
    if (!rawSecret) return null;

    const cookieHeader: string | undefined =
      (req as any).cookies?.[COOKIE_NAME] ??
      req.headers.cookie
        ?.split(";")
        .map((c) => c.trim())
        .find((c) => c.startsWith(`${COOKIE_NAME}=`))
        ?.split("=")
        .slice(1)
        .join("=");

    if (!cookieHeader) return null;

    const secret = new TextEncoder().encode(rawSecret);
    const { payload } = await jwtVerify(cookieHeader, secret);

    const openId = payload.sub;
    if (!openId) return null;

    const { getAuthDb } = await import("../appDb");
    const { db, users } = await getAuthDb();
    const result = await db.select().from(users).where(eq(users.openId, openId)).limit(1);

    const user = result[0] ?? null;
    if (!user) return null;

    const pv = typeof payload.pv === "string" ? payload.pv : "";
    if (pv !== passwordVersion(user.passwordHash)) return null;

    return user;
  } catch {
    return null;
  }
}

export async function createContext(
  opts: CreateExpressContextOptions
): Promise<TrpcContext> {
  const user = await getUserFromRequest(opts.req);
  const log = ((opts.req as any).log as Logger | undefined) ?? logger;
  return { req: opts.req, res: opts.res, user, log };
}
