import { describe, expect, mock, test } from "bun:test";
import { err, fromPromise, isErr, ok } from "@onrails/result";
import { getFallbackCounts } from "./fallback-metrics";
import { logSwallow } from "./log-swallow";
import { logger } from "./logger";
import { toError } from "./result-async";

type WarnArgs = [Record<string, unknown>, string];

const installWarnSpy = () => {
  const warn = mock((..._args: WarnArgs) => undefined);
  const original = logger.warn.bind(logger);
  logger.warn = warn as unknown as typeof logger.warn;
  const restore = () => {
    logger.warn = original;
  };
  return { warn, restore };
};

describe("logSwallow", () => {
  test("ignores Ok results without logging", () => {
    const { warn, restore } = installWarnSpy();
    try {
      logSwallow("test: should not log")(ok(42));
      expect(warn).not.toHaveBeenCalled();
    } finally {
      restore();
    }
  });

  test("logs Err results with label + ctx", () => {
    const { warn, restore } = installWarnSpy();
    try {
      logSwallow("test: boom", { conversationId: "c-1" })(
        err(new Error("nope")),
      );
      expect(warn).toHaveBeenCalledTimes(1);
      const call = warn.mock.calls[0];
      expect(call?.[1]).toBe("test: boom");
      expect(call?.[0]).toMatchObject({
        conversationId: "c-1",
        err: "nope",
      });
    } finally {
      restore();
    }
  });

  test("increments the fallback counter for the label on Err", () => {
    const { restore } = installWarnSpy();
    try {
      const label = `test: counted fallback ${crypto.randomUUID()}`;
      logSwallow(label)(err(new Error("nope")));
      logSwallow(label)(err(new Error("nope again")));
      expect(getFallbackCounts()[label]).toBe(2);
    } finally {
      restore();
    }
  });

  test("composes with ResultAsync.then for fire-and-forget pattern", async () => {
    const { warn, restore } = installWarnSpy();
    try {
      const failing = fromPromise(
        Promise.reject(new Error("db down")),
        toError,
      );
      const settled = await failing;
      logSwallow("test: persist failed")(settled);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.[1]).toBe("test: persist failed");
      expect(isErr(settled)).toBe(true);
    } finally {
      restore();
    }
  });
});
