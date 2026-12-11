import { describe, expect, it } from "bun:test";
import { findingsIn } from "./check-server-fn-middleware";

/**
 * The check is the only thing standing between a newly added server function
 * and a silently public endpoint, so its detection is pinned rather than
 * assumed. The examples run through `findingsIn` in-process: writing them under
 * `apps/dashboard/src` raced the real check, lint and typecheck when fanout ran
 * them side by side. The `check:server-fns` task covers the repository itself.
 */
describe("check:server-fns", () => {
  it("flags a server function that chains .handler() directly", () => {
    const source = `import { createServerFn } from "@tanstack/react-start";
export const bad = createServerFn({ method: "GET" }).handler(async () => 1);
`;
    expect(findingsIn("bare.ts", source)).toEqual([
      { file: "bare.ts", line: 2, method: "handler" },
    ]);
  });

  it("flags a validated server function with no middleware", () => {
    const source = `import { createServerFn } from "@tanstack/react-start";
export const bad = createServerFn({ method: "POST" })
  .validator((d: { a: string }) => d)
  .handler(async () => 1);
`;
    expect(findingsIn("validated.ts", source)).toEqual([
      { file: "validated.ts", line: 2, method: "validator" },
    ]);
  });

  it("accepts a guarded server function", () => {
    const source = `import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "~/server/middleware/session";
export const ok = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => 1);
`;
    expect(findingsIn("ok.ts", source)).toEqual([]);
  });
});
