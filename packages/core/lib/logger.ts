import pino from "pino";
import { findSqlStateError } from "./db-error";

export function toLoggableError(error: unknown): Record<string, unknown> {
  if (error instanceof Error) {
    const errorWithCode = error as Error & { code?: unknown };

    // Drizzle wraps DB failures in a query-dump Error with the real
    // postgres-js error on `.cause`; surface its structured fields so the
    // SQLSTATE/detail aren't lost behind the wrapper's SQL echo.
    const sqlStateError = findSqlStateError(error);

    return {
      name: error.name,
      message: error.message,
      ...(typeof errorWithCode.code === "string"
        ? { code: errorWithCode.code }
        : {}),
      ...(sqlStateError && sqlStateError !== error
        ? {
            dbCode: sqlStateError.code,
            dbMessage: sqlStateError.message,
            ...(typeof sqlStateError.detail === "string"
              ? { dbDetail: sqlStateError.detail }
              : {}),
            ...(typeof sqlStateError.constraint_name === "string"
              ? { dbConstraint: sqlStateError.constraint_name }
              : {}),
            ...(typeof sqlStateError.table_name === "string"
              ? { dbTable: sqlStateError.table_name }
              : {}),
          }
        : {}),
    };
  }

  return { message: String(error) };
}

const isNode =
  typeof process !== "undefined" && Boolean(process.versions?.node);

const logLevel =
  (isNode ? process.env.RENKONOS_LOG_LEVEL : undefined) || "info";

function createLogger() {
  if (!isNode) {
    // pino's browser build has no destination()/transports; it logs
    // to the console. This module reaches client bundles through the
    // @renkonos/core barrel, so it must stay browser-safe.
    return pino({ level: logLevel });
  }
  if (process.env.NODE_ENV !== "production") {
    return pino({
      level: logLevel,
      transport: {
        target: "pino-pretty",
        options: {
          colorize: true,
          translateTime: "HH:MM:ss Z",
          ignore: "pid,hostname",
          destination: 2,
        },
      },
    });
  }
  // MCP stdio uses stdout exclusively for JSON-RPC; all logs must go to stderr.
  return pino({ level: logLevel }, pino.destination(2));
}

export const logger = createLogger();

export type Logger = typeof logger;
