import { describe, expect, test } from "bun:test";
import { isErr, isOk } from "@onrails/result";
import { finalize } from "./port";

describe("finalize", () => {
  test("trims content and keeps the format", async () => {
    const res = await finalize("  \n# Title\n\n", "markdown");
    expect(isOk(res)).toBe(true);
    if (isOk(res)) {
      expect(res.value).toEqual({ content: "# Title", format: "markdown" });
    }
  });

  test("whitespace-only is empty_content with the default message", async () => {
    const res = await finalize(" \t\n ", "plaintext");
    expect(isErr(res)).toBe(true);
    if (isErr(res)) {
      expect(res.error.code).toBe("empty_content");
      expect(res.error.message).toBe("File is empty");
    }
  });

  test("uses the custom empty message when given", async () => {
    const res = await finalize("", "plaintext", "PDF has no extractable text");
    expect(isErr(res)).toBe(true);
    if (isErr(res)) {
      expect(res.error.code).toBe("empty_content");
      expect(res.error.message).toBe("PDF has no extractable text");
    }
  });
});
