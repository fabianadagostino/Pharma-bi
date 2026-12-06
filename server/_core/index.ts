import "dotenv/config";
import express from "express";
import compression from "compression";
import { createServer } from "http";
import fs from "fs";
import path from "path";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import rateLimit from "express-rate-limit";
import type { Request } from "express";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { getAllowedOrigins } from "./allowedOrigins";
import { securityHeaders } from "./securityHeaders";
import { logger, httpLogger } from "./logger";
import { csrfProtection, ensureCsrfToken } from "./csrf";
import { CSRF_COOKIE_NAME } from "../../shared/const";

async function startServer() {
  const app = express();
  const server = createServer(app);
  app.set("trust proxy", Number(process.env.TRUST_PROXY_HOPS || 1));

  app.use(httpLogger);
  app.use(securityHeaders);

  const cfAwareKeyGenerator = (req: Request): string => {
    const cfIp = req.headers["cf-connecting-ip"];
    return (typeof cfIp === "string" && cfIp.trim()) || req.ip || "unknown";
  };

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: cfAwareKeyGenerator,
    message: { error: "Muitas tentativas. Tente novamente em alguns minutos." },
  });

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: cfAwareKeyGenerator,
  });

  // CORS
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      const allowed = getAllowedOrigins();
      if (allowed.includes(origin)) {
        res.setHeader("Access-Control-Allow-Origin", origin);
        res.setHeader("Access-Control-Allow-Credentials", "true");
        res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-csrf-token");
        res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
      }
    }
    if (req.method === "OPTIONS") return res.sendStatus(204);
    next();
  });

  app.use(compression());
  app.use(express.json({ limit: "2mb" }));

  // CSRF: emitir token em toda resposta GET à SPA
  app.use("/api", (req, res, next) => {
    if (req.method === "GET") ensureCsrfToken(req, res);
    next();
  });

  // Health check
  app.get("/healthz", (_req, res) => res.json({ status: "ok" }));

  // CSRF token endpoint
  app.get("/api/csrf-token", (req, res) => {
    const token = ensureCsrfToken(req, res);
    res.json({ csrfToken: token });
  });

  // Auth routes com CSRF + rate limit
  app.use("/api/auth", authLimiter, csrfProtection);

  // tRPC
  app.use(
    "/api/trpc",
    apiLimiter,
    createExpressMiddleware({ router: appRouter, createContext }),
  );

  // SPA fallback
  const isProduction = process.env.NODE_ENV === "production";
  if (isProduction) {
    const distPublic = path.resolve("dist/public");
    if (fs.existsSync(distPublic)) {
      app.use(express.static(distPublic, { maxAge: "1h" }));
      app.get("*", (_req, res) => {
        res.sendFile(path.join(distPublic, "index.html"));
      });
    }
  } else {
    const { setupVite } = await import("./vite");
    await setupVite(app, server);
  }

  const PORT = Number(process.env.PORT) || 3002;
  server.listen(PORT, () => {
    logger.info(`Pharma BI AI rodando em http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  logger.fatal({ err }, "Falha ao iniciar servidor");
  process.exit(1);
});
