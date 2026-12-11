import { describe, expect, it } from "bun:test";
import { isErr, isOk } from "@onrails/result";
import { z } from "zod";
import { json, parseJsonBody } from "./http";

const schema = z.object({ id: z.string(), count: z.number() });

const post = (body: string): Request =>
  new Request("http://localhost/api/test", { method: "POST", body });

describe("json", () => {
  it("serializes the body with the given status and JSON content type", async () => {
    const res = json(503, { error: "down" });
    expect(res.status).toBe(503);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(await res.json()).toEqual({ error: "down" });
  });
});

describe("parseJsonBody", () => {
  it("returns the parsed value for a valid body", async () => {
    const result = await parseJsonBody(post('{"id":"a","count":2}'), schema);
    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value).toEqual({ id: "a", count: 2 });
    }
  });

  it("returns a 400 invalid_json Response for unparseable JSON", async () => {
    const result = await parseJsonBody(post("not-json"), schema);
    expect(isErr(result)).toBe(true);
    if (isErr(result)) {
      expect(result.error.status).toBe(400);
      const body = (await result.error.json()) as { error: string };
      expect(body.error).toBe("invalid_json");
    }
  });

  it("returns a 400 invalid_body Response with a schema-derived message", async () => {
    const result = await parseJsonBody(post('{"id":"a"}'), schema);
    expect(isErr(result)).toBe(true);
    if (isErr(result)) {
      expect(result.error.status).toBe(400);
      const body = (await result.error.json()) as {
        error: string;
        expected: string;
      };
      expect(body.error).toBe("invalid_body");
      expect(body.expected).toContain("count");
    }
  });
});
