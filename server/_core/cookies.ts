import { parse as parseCookieHeader } from "cookie";
import type { CookieOptions, Request } from "express";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

function isIpAddress(host: string) {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return true;
  return host.includes(":");
}

function isSecureRequest(req: Request): boolean {
  if (process.env.FORCE_SECURE_COOKIES === "true") return true;
  if (process.env.FORCE_SECURE_COOKIES === "false") return false;

  const host = (req.hostname || "").toLowerCase();
  const isLocal = LOCAL_HOSTS.has(host) || isIpAddress(host);

  const cfVisitor = req.headers["cf-visitor"];
  if (typeof cfVisitor === "string") {
    try {
      const parsed = JSON.parse(cfVisitor) as { scheme?: string };
      if (parsed.scheme === "https") return true;
      if (parsed.scheme === "http") return false;
    } catch { /* ignore */ }
  }

  const forwardedProto = req.headers["x-forwarded-proto"];
  if (forwardedProto) {
    const protoList = Array.isArray(forwardedProto) ? forwardedProto : forwardedProto.split(",");
    if (protoList.some(proto => proto.trim().toLowerCase() === "https")) return true;
    if (protoList.every(proto => proto.trim().toLowerCase() === "http")) {
      if (process.env.NODE_ENV === "production" && !isLocal) return true;
      return false;
    }
  }

  if (req.protocol === "https") return true;
  if (process.env.NODE_ENV === "production" && !isLocal) return true;

  return false;
}

function getCookieDomain(host: string): string | undefined {
  if (LOCAL_HOSTS.has(host) || isIpAddress(host)) return undefined;
  // Ajustar quando o domínio de produção estiver definido
  return undefined;
}

export function parseRequestCookies(req: Request): Record<string, string | undefined> {
  const parsed = (req as Request & { cookies?: Record<string, string | undefined> }).cookies;
  if (parsed && typeof parsed === "object") return parsed;

  const header = req.headers.cookie;
  if (!header) return {};
  try {
    return parseCookieHeader(header);
  } catch {
    return {};
  }
}

export function getSessionCookieOptions(
  req: Request
): Pick<CookieOptions, "domain" | "httpOnly" | "path" | "sameSite" | "secure"> {
  const host = req.hostname || "";
  const isLocal = LOCAL_HOSTS.has(host) || isIpAddress(host);
  const secure = isLocal ? false : isSecureRequest(req);

  return {
    httpOnly: true,
    path: "/",
    domain: getCookieDomain(host),
    sameSite: "lax" as const,
    secure,
  };
}
