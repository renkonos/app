import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { isErr, isOk } from "@onrails/result";
import { BeltClient, parseReply, quoteArg } from "./belt-client";

const fakeBelt = [
  process.execPath,
  join(import.meta.dir, "test/fixtures/fake-belt.ts"),
];

describe("quoteArg", () => {
  test.each([
    ["plain token", "goto", "goto"],
    ["locator with a space", "text=Save it", '"text=Save it"'],
    ["quotes and backslashes", 'say "hi" \\o/', '"say \\"hi\\" \\\\o/"'],
    ["a leading #", "#q", '"#q"'],
    ["empty", "", '""'],
    ["line breaks and a tab", "a\r\nb\tc", '"a\\r\\nb\\tc"'],
    ["a JS \\n escape stays two characters", 'x = "\\n"', '"x = \\"\\\\n\\""'],
  ])("%s", (_, input, expected) => {
    expect(quoteArg(input)).toBe(expected);
  });
});

describe("parseReply", () => {
  test("no JSON line (close) is ok", () => {
    expect(parseReply([])).toEqual({ ok: true });
  });

  test("keeps a multi-line value intact", () => {
    expect(parseReply(['{"step":1,"ok":true,"value":"a\\nb","ms":1}'])).toEqual(
      {
        ok: true,
        value: "a\nb",
      },
    );
  });

  test("an err step carries its message", () => {
    expect(parseReply(['{"ok":false,"error":"no element matched"}'])).toEqual({
      ok: false,
      error: "no element matched",
    });
  });
});

describe("BeltClient", () => {
  test("a hung process times out and is killed", async () => {
    const client = new BeltClient({ command: fakeBelt, replyTimeoutMs: 200 });
    const result = await client.send("hover", "sel=a");
    expect(isErr(result) && result.error.message).toContain("did not answer");
    // The kill lands asynchronously; poll rather than guess a delay.
    for (let i = 0; i < 100 && !client.exited; i++) await Bun.sleep(20);
    expect(client.exited).toBe(true);
  });

  test("commands queue, so concurrent sends get their own replies", async () => {
    const client = new BeltClient({ command: fakeBelt, replyTimeoutMs: 2_000 });
    const [a, b] = await Promise.all([
      client.send("goto", "a"),
      client.send("goto", "b"),
    ]);
    expect(isOk(a) && a.value).toEqual({ ok: true, value: "a" });
    expect(isOk(b) && b.value).toEqual({ ok: true, value: "b" });
    await client.close();
  });
});
