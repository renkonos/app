import { describe, expect, test } from "bun:test";
import { blocksStartup, classifyPg, fixFor, type PgFacts } from "./pg-image";

const WANT = "pgvector/pgvector:pg18";
const NEW = "renkonos_renkonos-pgdata-18";
const OLD = "renkonos_renkonos-pgdata";

const facts = (over: Partial<PgFacts>): PgFacts => ({
  wantedImage: WANT,
  wantedVolume: NEW,
  container: null,
  volumes: [],
  ...over,
});

const container = (image: string, volume: string) => ({
  name: "renkonos-postgres-1",
  image,
  running: true,
  volume,
});

describe("classifyPg", () => {
  test.each([
    ["fresh clone", facts({}), "current"],
    [
      "running the wanted image",
      facts({ container: container(WANT, NEW), volumes: [NEW] }),
      "current",
    ],
    [
      "container on the old major",
      facts({
        container: container("pgvector/pgvector:pg17", OLD),
        volumes: [OLD],
      }),
      "stale-container",
    ],
    ["container removed, only old data", facts({ volumes: [OLD] }), "orphaned"],
    [
      "upgraded, old volume kept",
      facts({ container: container(WANT, NEW), volumes: [OLD, NEW] }),
      "leftover",
    ],
  ] as const)("%s", (_, input, kind) => {
    expect(classifyPg(input).kind).toBe(kind);
  });

  test("only stale and orphaned block startup", () => {
    expect(blocksStartup(classifyPg(facts({ volumes: [OLD] })))).toBe(true);
    expect(
      blocksStartup(
        classifyPg(
          facts({ container: container(WANT, NEW), volumes: [OLD, NEW] }),
        ),
      ),
    ).toBe(false);
  });

  test("leftover fix names the old volume, never the live one", () => {
    const fix = fixFor(
      classifyPg(
        facts({ container: container(WANT, NEW), volumes: [OLD, NEW] }),
      ),
    );
    expect(fix).toContain(OLD);
    expect(fix).not.toContain(NEW);
  });
});
