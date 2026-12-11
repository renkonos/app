import { describe, expect, it } from "bun:test";
import type { ArtifactReference } from "@renkonos/core";
import { renderMention } from "./mention-render";
import type { MentionData } from "./mention-search";

// `renderMention` rather than `serializeDraft`: the latter needs a live
// Lexical editor. The tree walk around this function is trivial glue; the
// contract that matters — what a chip turns into, and which chips attach a
// reference — is all here.

const ARTIFACT_ID = "11111111-1111-4111-8111-111111111111";
const ENTITY_ID = "22222222-2222-4222-8222-222222222222";

const artifact: MentionData = {
  kind: "artifact",
  id: ARTIFACT_ID,
  sub: "book",
};
const entity: MentionData = { kind: "entity", id: ENTITY_ID, sub: "Person" };

describe("composer mention serialization", () => {
  it("renders an artifact chip as its bare title and attaches a reference", () => {
    const references: ArtifactReference[] = [];
    const text = renderMention(artifact, "Learn You a Haskell", references);

    expect(text).toBe("Learn You a Haskell");
    expect(references).toEqual([
      { artifactId: ARTIFACT_ID, title: "Learn You a Haskell" },
    ]);
  });

  it("keeps an entity chip as inline @text and attaches nothing", () => {
    // There is no server-side entity reference type; the model resolves the
    // name via graph_search, so the `@` has to survive into the prose.
    const references: ArtifactReference[] = [];
    const text = renderMention(entity, "Ada Lovelace", references);

    expect(text).toBe("@Ada Lovelace");
    expect(references).toEqual([]);
  });

  it("dedupes an artifact mentioned twice in one draft", () => {
    const references: ArtifactReference[] = [];
    renderMention(artifact, "Notes", references);
    renderMention(artifact, "Notes", references);

    expect(references).toHaveLength(1);
  });

  it("attaches both when two different artifacts are mentioned", () => {
    const references: ArtifactReference[] = [];
    renderMention(artifact, "Notes", references);
    renderMention({ ...artifact, id: ENTITY_ID }, "Other", references);

    expect(references.map((r) => r.artifactId)).toEqual([
      ARTIFACT_ID,
      ENTITY_ID,
    ]);
  });
});
