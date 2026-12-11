import { describe, expect, it, mock } from "bun:test";
import { copyToClipboard } from "./clipboard";

describe("copyToClipboard", () => {
  it("returns false for empty input", async () => {
    const result = await copyToClipboard("");
    expect(result).toBe(false);
  });

  it("uses navigator.clipboard.writeText when available", async () => {
    const originalNavigator = globalThis.navigator;
    const writeTextMock = mock(() => Promise.resolve());

    Object.defineProperty(globalThis, "navigator", {
      value: {
        clipboard: {
          writeText: writeTextMock,
        },
      },
      writable: true,
      configurable: true,
    });

    try {
      const result = await copyToClipboard("hello world");
      expect(result).toBe(true);
      expect(writeTextMock).toHaveBeenCalledWith("hello world");
    } finally {
      Object.defineProperty(globalThis, "navigator", {
        value: originalNavigator,
        writable: true,
        configurable: true,
      });
    }
  });

  it("handles undefined navigator.clipboard gracefully without throwing", async () => {
    const originalNavigator = globalThis.navigator;

    Object.defineProperty(globalThis, "navigator", {
      value: {},
      writable: true,
      configurable: true,
    });

    try {
      const result = await copyToClipboard("test text");
      // In bun unit environment without document, it safely returns false
      expect(result).toBe(false);
    } finally {
      Object.defineProperty(globalThis, "navigator", {
        value: originalNavigator,
        writable: true,
        configurable: true,
      });
    }
  });
});
