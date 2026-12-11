import type { ArtifactReference } from "@renkonos/core";
import {
  $getRoot,
  $isLineBreakNode,
  $isTextNode,
  type EditorState,
  type ElementNode,
  type LexicalNode,
} from "lexical";
import {
  $isBeautifulMentionNode,
  type BeautifulMentionNode,
} from "lexical-beautiful-mentions";
import { renderMention } from "./mention-render";
import type { MentionData } from "./mention-search";

export type ComposerDraft = {
  /** Plain text sent as the message body. */
  text: string;
  /** Artifact chips present at send time, deduped, in document order. */
  references: ArtifactReference[];
};

export const mentionData = (node: BeautifulMentionNode): MentionData =>
  (node.getData() ?? {}) as unknown as MentionData;

const serializeNode = (
  node: LexicalNode,
  references: ArtifactReference[],
): string => {
  if ($isBeautifulMentionNode(node)) {
    return renderMention(mentionData(node), node.getValue(), references);
  }
  if ($isTextNode(node)) return node.getTextContent();
  if ($isLineBreakNode(node)) return "\n";
  return node.getTextContent();
};

const hasChildren = (node: LexicalNode): node is ElementNode =>
  "getChildren" in node;

/**
 * Read the editor into what the transport needs. The editor is the single
 * source of truth for attached artifacts — deleting a chip detaches its
 * reference, which the previous parallel `references[]` array could not
 * guarantee.
 */
export const serializeDraft = (state: EditorState): ComposerDraft =>
  state.read(() => {
    const references: ArtifactReference[] = [];
    const text = $getRoot()
      .getChildren()
      .map((block) =>
        hasChildren(block)
          ? block
              .getChildren()
              .map((child) => serializeNode(child, references))
              .join("")
          : serializeNode(block, references),
      )
      .join("\n")
      .trim();
    return { text, references };
  });
