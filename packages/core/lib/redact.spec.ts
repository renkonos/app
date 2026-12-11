import { describe, expect, it } from "bun:test";
import { redactUrlCredentials } from "./redact";

describe("redactUrlCredentials", () => {
  it("replaces the password while keeping the parts a log is read for", () => {
    expect(
      redactUrlCredentials("postgres://postgres:s3cret@postgres:5432/postgres"),
    ).toBe("postgres://postgres:***@postgres:5432/postgres");
  });

  it("leaves a credential-free url untouched", () => {
    expect(redactUrlCredentials("http://ollama:11434/")).toBe(
      "http://ollama:11434/",
    );
  });

  it("keeps a lone username, which is not a secret", () => {
    expect(redactUrlCredentials("postgres://postgres@postgres:5432/db")).toBe(
      "postgres://postgres@postgres:5432/db",
    );
  });

  it("refuses to echo back input it cannot parse", () => {
    expect(redactUrlCredentials("postgres//:oops@nope")).toBe(
      "<unparseable url>",
    );
  });

  it("redacts a password made entirely of url-unsafe characters", () => {
    const redacted = redactUrlCredentials(
      "postgres://user:p%40ss%2Fword@host:5432/db",
    );
    expect(redacted).not.toContain("ss%2Fword");
    expect(redacted).toBe("postgres://user:***@host:5432/db");
  });
});
