import { describe, expect, test } from "bun:test";
import {
  findSqlStateCode,
  findSqlStateError,
  isTransientSqlState,
  retryOnTransientDbError,
  sqlStateToErrorCode,
} from "./db-error";
import { toLoggableError } from "./logger";

const pgError = (code: string, extra: Record<string, unknown> = {}): Error =>
  Object.assign(new Error("deadlock detected"), { code, ...extra });

/** Drizzle-style wrapper: SQL + params in message, real error on cause. */
const wrapped = (cause: Error): Error =>
  Object.assign(
    new Error(
      "Failed query: INSERT INTO entities ...\nparams: S3,Tool,DynamoDB,Tool",
    ),
    { cause },
  );

describe("findSqlStateError / findSqlStateCode", () => {
  test("reads the code off a direct postgres error", () => {
    expect(findSqlStateCode(pgError("40P01"))).toBe("40P01");
  });

  test("walks the cause chain through a query wrapper", () => {
    expect(findSqlStateCode(wrapped(pgError("21000")))).toBe("21000");
    expect(findSqlStateError(wrapped(pgError("21000")))?.message).toBe(
      "deadlock detected",
    );
  });

  test("ignores non-SQLSTATE codes (Node errno strings, numbers)", () => {
    expect(
      findSqlStateCode(Object.assign(new Error("x"), { code: "ECONNRESET" })),
    ).toBeUndefined();
    expect(
      findSqlStateCode(Object.assign(new Error("x"), { code: 42 })),
    ).toBeUndefined();
    expect(findSqlStateCode(new Error("plain"))).toBeUndefined();
    expect(findSqlStateCode("not an error")).toBeUndefined();
  });
});

describe("sqlStateToErrorCode", () => {
  test("names the common states, generic slug otherwise", () => {
    expect(sqlStateToErrorCode("40P01")).toBe("deadlock_detected");
    expect(sqlStateToErrorCode("21000")).toBe("cardinality_violation");
    expect(sqlStateToErrorCode("23505")).toBe("unique_violation");
    expect(sqlStateToErrorCode("0A000")).toBe("db_error_0a000");
  });
});

describe("isTransientSqlState", () => {
  test("only deadlock and serialization failure are retryable", () => {
    expect(isTransientSqlState("40P01")).toBe(true);
    expect(isTransientSqlState("40001")).toBe(true);
    expect(isTransientSqlState("21000")).toBe(false);
    expect(isTransientSqlState("23505")).toBe(false);
  });
});

describe("retryOnTransientDbError", () => {
  test("retries a deadlock and succeeds", async () => {
    let calls = 0;
    const retries: string[] = [];
    const result = await retryOnTransientDbError(
      async () => {
        calls++;
        if (calls < 3) throw wrapped(pgError("40P01"));
        return "ok";
      },
      { backoffMs: 1, onRetry: (code) => retries.push(code) },
    );
    expect(result).toBe("ok");
    expect(calls).toBe(3);
    expect(retries).toEqual(["40P01", "40P01"]);
  });

  test("does not retry non-transient errors", async () => {
    let calls = 0;
    await expect(
      retryOnTransientDbError(
        async () => {
          calls++;
          throw wrapped(pgError("21000"));
        },
        { backoffMs: 1 },
      ),
    ).rejects.toThrow();
    expect(calls).toBe(1);
  });

  test("gives up after the attempt budget", async () => {
    let calls = 0;
    await expect(
      retryOnTransientDbError(
        async () => {
          calls++;
          throw pgError("40001");
        },
        { attempts: 2, backoffMs: 1 },
      ),
    ).rejects.toThrow("deadlock detected");
    expect(calls).toBe(2);
  });
});

describe("toLoggableError with wrapped db errors", () => {
  test("surfaces the cause's SQLSTATE and detail past the query dump", () => {
    const logged = toLoggableError(
      wrapped(pgError("40P01", { detail: "Process 123 waits for ShareLock" })),
    );
    expect(logged.dbCode).toBe("40P01");
    expect(logged.dbMessage).toBe("deadlock detected");
    expect(logged.dbDetail).toBe("Process 123 waits for ShareLock");
  });

  test("adds nothing extra for plain errors", () => {
    const logged = toLoggableError(new Error("boom"));
    expect(logged).toEqual({ name: "Error", message: "boom" });
  });
});
