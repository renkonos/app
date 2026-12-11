import { describe, expect, it } from "bun:test";
import { WAITLIST_FIELDS } from "../src/content/access";
import { parseWaitlistForm } from "./waitlist";

type Fields = Partial<Record<keyof typeof WAITLIST_FIELDS, string>>;

const form = (fields: Fields): FormData => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    data.set(WAITLIST_FIELDS[key as keyof typeof WAITLIST_FIELDS], value);
  }
  return data;
};

describe("parseWaitlistForm", () => {
  it("normalizes the email and drops a blank note", () => {
    expect(
      parseWaitlistForm(form({ email: "  Ada@Example.COM ", note: "   " })),
    ).toEqual({
      _tag: "Entry",
      entry: { email: "ada@example.com", note: undefined },
    });
  });

  it("keeps a trimmed note", () => {
    expect(
      parseWaitlistForm(
        form({ email: "ada@example.com", note: " team docs " }),
      ),
    ).toEqual({
      _tag: "Entry",
      entry: { email: "ada@example.com", note: "team docs" },
    });
  });

  it.each([
    ["a missing email", {}],
    ["a malformed email", { email: "not-an-email" }],
    ["an overlong note", { email: "ada@example.com", note: "x".repeat(1001) }],
  ])("rejects %s", (_, fields: Fields) => {
    expect(parseWaitlistForm(form(fields))).toEqual({ _tag: "Invalid" });
  });

  it("flags a filled honeypot before validating anything", () => {
    expect(
      parseWaitlistForm(form({ email: "bad", trap: "https://spam.example" })),
    ).toEqual({ _tag: "Bot" });
  });
});
