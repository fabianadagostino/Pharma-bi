import { randomUUID } from "crypto";
import type { IncomingMessage, ServerResponse } from "http";
import pino from "pino";
import { pinoHttp } from "pino-http";

const isDev = process.env.NODE_ENV === "development";
const level = process.env.LOG_LEVEL?.trim() || (isDev ? "debug" : "info");

export const REDACT_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  'req.headers["x-csrf-token"]',
  'req.headers["stripe-signature"]',
  'res.headers["set-cookie"]',
];

export const logger = pino({
  level,
  redact: { paths: REDACT_PATHS, remove: true },
  ...(isDev
    ? {
        transport: {
          target: "pino-pretty",
          options: {
            colorize: true,
            translateTime: "SYS:HH:MM:ss",
            ignore: "pid,hostname",
          },
        },
      }
    : {}),
});

export type Logger = typeof logger;

export const httpLogger = pinoHttp({
  logger,
  genReqId: (req: IncomingMessage, res: ServerResponse) => {
    const cfRay = req.headers["cf-ray"];
    const id = (typeof cfRay === "string" && cfRay.trim()) || randomUUID();
    res.setHeader("x-request-id", id);
    return id;
  },
  customLogLevel: (_req, res, err) => {
    if (err || res.statusCode >= 500) return "error";
    if (res.statusCode >= 400) return "warn";
    return "info";
  },
  autoLogging: {
    ignore: (req: IncomingMessage) => {
      const url = req.url || "";
      return url === "/healthz" || url === "/favicon.ico" || url.startsWith("/assets/");
    },
  },
});
