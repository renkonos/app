import { describe, expect, test } from "bun:test";
import {
  apiKeyHashMatches,
  generateApiKeySecret,
  hashApiKeySecret,
} from "./api-key-crypto";

describe("api-key-crypto", () => {
  test("a generated secret is prefixed, unique, and never stored in the clear", () => {
    const first = generateApiKeySecret();
    const second = generateApiKeySecret();

    expect(first.startsWith("rk_")).toBe(true);
    expect(first).not.toBe(second);
    expect(hashApiKeySecret(first)).not.toContain(first.slice(3));
  });

  test("hashing is stable and comparison is exact", () => {
    const secret = generateApiKeySecret();
    expect(
      apiKeyHashMatches(hashApiKeySecret(secret), hashApiKeySecret(secret)),
    ).toBe(true);
    expect(
      apiKeyHashMatches(
        hashApiKeySecret(secret),
        hashApiKeySecret(generateApiKeySecret()),
      ),
    ).toBe(false);
  });
});
