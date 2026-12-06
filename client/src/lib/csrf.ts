import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME } from "@shared/const";

function readCsrfCookie(): string | null {
  if (typeof document === "undefined") return null;
  const parts = document.cookie.split(";");
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed.startsWith(`${CSRF_COOKIE_NAME}=`)) continue;
    const value = trimmed.slice(CSRF_COOKIE_NAME.length + 1);
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
  return null;
}

export async function ensureCsrfToken(): Promise<string> {
  const fromCookie = readCsrfCookie();
  if (fromCookie) return fromCookie;

  const res = await fetch("/api/csrf-token", { credentials: "include" });
  const data = (await res.json().catch(() => ({}))) as { csrfToken?: string };
  const token = data.csrfToken || readCsrfCookie();
  if (!token) {
    throw new Error("Não foi possível obter o token de segurança. Recarregue a página.");
  }
  return token;
}

export async function csrfFetch(
  input: RequestInfo | URL,
  init: RequestInit = {}
): Promise<Response> {
  const token = await ensureCsrfToken();
  const headers = new Headers(init.headers);
  headers.set(CSRF_HEADER_NAME, token);
  if (!headers.has("Content-Type") && init.body) {
    headers.set("Content-Type", "application/json");
  }
  return fetch(input, { ...init, credentials: "include", headers });
}
