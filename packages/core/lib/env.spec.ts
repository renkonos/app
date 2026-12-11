import { afterEach, describe, expect, it } from "bun:test";
import { getEnv } from "./env";

/**
 * Compose renders an unset variable as an empty string (`FOO: ${FOO:-}`), which
 * is how a prod boot loop happened: `RENKONOS_SEARCH_PROVIDER=""` reached the
 * provider enum, failed validation, and took every app service down on start.
 * These vars must read as absent, not as the empty string.
 */
const CLOSED_SET_VARS = [
  "RENKONOS_LOG_LEVEL",
  "RENKONOS_INFERENCE_PROVIDER",
  "RENKONOS_EMBEDDING_PROVIDER",
  "RENKONOS_COMPLETION_PROVIDER",
  "RENKONOS_EXTRACTION_PROVIDER",
  "RENKONOS_SEARCH_PROVIDER",
] as const;

type ClosedSetVar = (typeof CLOSED_SET_VARS)[number];

const OPTIONAL_CREDENTIAL_VARS = [
  "RENKONOS_SEARXNG_URL",
  "RENKONOS_BRAVE_API_KEY",
  "RENKONOS_TAVILY_API_KEY",
] as const;

type OptionalCredentialVar = (typeof OPTIONAL_CREDENTIAL_VARS)[number];

const touched = new Set<string>();

const setEnv = (key: string, value: string): void => {
  touched.add(key);
  process.env[key] = value;
};

afterEach(() => {
  for (const key of touched) delete process.env[key];
  touched.clear();
});

describe("getEnv", () => {
  it.each([...CLOSED_SET_VARS])(
    "reads an empty %s as unset",
    (key: ClosedSetVar) => {
      setEnv(key, "");
      expect(getEnv()[key]).toBeUndefined();
    },
  );

  it.each([...OPTIONAL_CREDENTIAL_VARS])(
    "reads an empty %s as unset",
    (key: OptionalCredentialVar) => {
      setEnv(key, "");
      expect(getEnv()[key]).toBeUndefined();
    },
  );

  it("still passes a real value through", () => {
    setEnv("RENKONOS_SEARCH_PROVIDER", "searxng");
    setEnv("RENKONOS_SEARXNG_URL", "http://searxng:8080");
    const env = getEnv();
    expect(env.RENKONOS_SEARCH_PROVIDER).toBe("searxng");
    expect(env.RENKONOS_SEARXNG_URL).toBe("http://searxng:8080");
  });

  it("reads an empty numeric var as unset rather than NaN", () => {
    setEnv("RENKONOS_SEARCH_MAX_RESULTS", "");
    expect(getEnv().RENKONOS_SEARCH_MAX_RESULTS).toBeUndefined();
  });
});
