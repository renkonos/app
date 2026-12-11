import { describe, expect, it } from "bun:test";
import { parseExtractionResultValue } from "./extraction-types";

describe("parseExtractionResultValue — relation confidence + temporal", () => {
  it("parses confidence and ISO temporal hints", () => {
    const result = parseExtractionResultValue({
      entities: [],
      relations: [
        {
          fromName: "Alan",
          toName: "Acme",
          type: "WORKED_AT",
          confidence: 0.8,
          validFrom: "2019-01-01T00:00:00.000Z",
          validTo: "2021-06-01T00:00:00.000Z",
        },
      ],
    });
    expect(result).not.toBeNull();
    const rel = result?.relations[0];
    expect(rel?.confidence).toBe(0.8);
    expect(rel?.validFrom).toBe("2019-01-01T00:00:00.000Z");
    expect(rel?.validTo).toBe("2021-06-01T00:00:00.000Z");
  });

  it("omits the fields when absent (defaults applied at persist)", () => {
    const result = parseExtractionResultValue({
      entities: [],
      relations: [{ fromName: "A", toName: "B", type: "KNOWS" }],
    });
    const rel = result?.relations[0];
    expect(rel?.confidence).toBeUndefined();
    expect(rel?.validTo).toBeUndefined();
  });

  it("drops an out-of-range confidence instead of failing the whole parse", () => {
    const result = parseExtractionResultValue({
      entities: [],
      relations: [{ fromName: "A", toName: "B", type: "KNOWS", confidence: 5 }],
    });
    // The relation survives; only the bad confidence is dropped.
    expect(result).not.toBeNull();
    expect(result?.relations).toHaveLength(1);
    expect(result?.relations[0]?.confidence).toBeUndefined();
  });

  it("accepts the subject/object/relation triple vocabulary", () => {
    // The exact shape a model emitted that used to fail the whole extraction.
    const result = parseExtractionResultValue({
      entities: [
        { type: "Person", name: "The Enterprise Developer From Hell" },
      ],
      relations: [
        {
          subject: "The Enterprise Developer From Hell",
          relation: "alias_of",
          object: "EDFH",
        },
      ],
    });
    expect(result).not.toBeNull();
    const rel = result?.relations[0];
    expect(rel?.fromName).toBe("The Enterprise Developer From Hell");
    expect(rel?.toName).toBe("EDFH");
    expect(rel?.type).toBe("alias_of");
  });

  it("prefers canonical keys when both canonical and alias are present", () => {
    const result = parseExtractionResultValue({
      entities: [],
      relations: [
        {
          fromName: "A",
          subject: "X",
          toName: "B",
          object: "Y",
          type: "KNOWS",
        },
      ],
    });
    const rel = result?.relations[0];
    expect(rel?.fromName).toBe("A");
    expect(rel?.toName).toBe("B");
  });
});
