const DEV_ORIGINS = [
  "http://localhost:3000",
  "http://localhost:3002",
  "http://localhost:5173",
  "http://127.0.0.1:3000",
  "http://127.0.0.1:3002",
  "http://127.0.0.1:5173",
];

function parseOriginList(raw: string): string[] {
  return raw.split(",").map((o) => o.trim()).filter(Boolean);
}

export function getAllowedOrigins(): string[] {
  if (process.env.NODE_ENV === "production") {
    const parsed = parseOriginList(process.env.CORS_ORIGINS || "")
      .filter((origin) => origin !== "*");
    return parsed.length > 0 ? parsed : [];
  }
  return DEV_ORIGINS;
}

export function corsAllowsAnyOrigin(origins: string[] = getAllowedOrigins()): boolean {
  if (process.env.NODE_ENV === "production") return false;
  return origins.includes("*");
}
