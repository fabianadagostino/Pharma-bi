import { randomBytes, timingSafeEqual } from "crypto";
import type { NextFunction, Request, Response } from "express";
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME } from "../../shared/const";
import { corsAllowsAnyOrigin, getAllowedOrigins } from "./allowedOrigins";
import { getSessionCookieOptions, parseRequestCookies } from "./cookies";

const CSRF_TOKEN_BYTES = 32;

export function generateCsrfToken(): string {
  return randomBytes(CSRF_TOKEN_BYTES).toString("hex");
}

export function getCsrfCookieOptions(req: Request) {
  return { ...getSessionCookieOptions(req), httpOnly: false as const };
}

export function readCsrfCookie(req: Request): string | undefined {
  const cookies = parseRequestCookies(req);
  const value = cookies[CSRF_COOKIE_NAME];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function setCsrfCookie(req: Request, res: Response, token: string): void {
  res.cookie(CSRF_COOKIE_NAME, token, {
    ...getCsrfCookieOptions(req),
    maxAge: 1000 * 60 * 60 * 24 * 7,
  });
}

export function ensureCsrfToken(req: Request, res: Response): string {
  const existing = readCsrfCookie(req);
  if (existing && existing.length >= CSRF_TOKEN_BYTES) {
    setCsrfCookie(req, res, existing);
    return existing;
  }
  const token = generateCsrfToken();
  setCsrfCookie(req, res, token);
  return token;
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function requestOrigin(req: Request): string | undefined {
  const origin = req.headers.origin;
  if (typeof origin === "string" && origin.trim()) return origin.trim();
  return undefined;
}

function sameOriginFallback(req: Request): string {
  const host = req.get("host") || req.hostname || "";
  const protoHeader = req.headers["x-forwarded-proto"];
  const protoFromForwarded = Array.isArray(protoHeader)
    ? protoHeader[0]
    : protoHeader?.split(",")[0]?.trim();
  const proto = protoFromForwarded || (req.protocol === "https" ? "https" : "http");
  return `${proto}://${host}`;
}

export function isAllowedRequestOrigin(req: Request): boolean {
  const origin = requestOrigin(req);
  if (!origin) return true;
  const allowed = getAllowedOrigins();
  if (allowed.includes(origin)) return true;
  if (origin === sameOriginFallback(req)) return true;
  if (corsAllowsAnyOrigin(allowed)) return true;
  return false;
}

export function validateCsrfRequest(req: Request): { ok: true } | { ok: false; error: string } {
  if (!isAllowedRequestOrigin(req)) {
    return { ok: false, error: "Origem não permitida." };
  }
  const cookieToken = readCsrfCookie(req);
  const headerToken = req.get(CSRF_HEADER_NAME) || req.get("x-csrf-token");
  if (!cookieToken || !headerToken || !safeEqual(cookieToken, headerToken.trim())) {
    return { ok: false, error: "Token CSRF inválido ou ausente." };
  }
  return { ok: true };
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function csrfProtection(req: Request, res: Response, next: NextFunction) {
  if (SAFE_METHODS.has(req.method.toUpperCase())) return next();
  const result = validateCsrfRequest(req);
  if (!result.ok) return res.status(403).json({ error: result.error });
  return next();
}
