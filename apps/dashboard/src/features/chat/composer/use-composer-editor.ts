import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import type { ArtifactReference } from "@renkonos/core";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  COMMAND_PRIORITY_LOW,
  KEY_ENTER_COMMAND,
} from "lexical";
import {
  BeautifulMentionNode,
  useBeautifulMentions,
} from "lexical-beautiful-mentions";
import { useEffect, useRef, useState } from "react";
import { type ComposerDraft, mentionData, serializeDraft } from "./serialize";
import type { SlashAction } from "./slash-commands";

/** Data a `/` menu item carries so the node transform can act on it. */
export type SlashItemData = {
  hint: string;
  op: "fill" | SlashAction;
  /** Present when `op === "fill"`. */
  prompt?: string;
};

export type ComposerActions = {
  onSubmit: (draft: ComposerDraft) => boolean;
  onNewChat?: (() => void) | undefined;
};

const replaceContent = (text: string): void => {
  const root = $getRoot();
  root.clear();
  const paragraph = $createParagraphNode();
  paragraph.append($createTextNode(text));
  root.append(paragraph);
  paragraph.selectEnd();
};

/**
 * A `/` selection inserts a mention node like any other; we intercept it in a
 * node transform, remove the chip, and run the command it stood for. Keeping
 * `/` on the same plugin as `@` is what makes Enter-to-pick, arrow keys, and
 * the shared menu work for both without duplicating any of it.
 */
const applySlashCommand = (
  node: BeautifulMentionNode,
  onNewChat: (() => void) | undefined,
): void => {
  if (node.getTrigger() !== "/") return;
  const data = mentionData(node) as unknown as SlashItemData;
  node.remove();

  switch (data.op) {
    case "fill":
      replaceContent(`${data.prompt ?? ""} `);
      return;
    case "clear-input":
      $getRoot().clear();
      return;
    case "new-chat":
      queueMicrotask(() => onNewChat?.());
      break;
  }
};

/**
 * Enter-to-send, `/`-command dispatch, and an `isEmpty` flag for the send
 * button. Must be called inside `LexicalComposer`.
 */
export function useComposerEditor({ onSubmit, onNewChat }: ComposerActions) {
  const [editor] = useLexicalComposerContext();
  const [isEmpty, setIsEmpty] = useState(true);

  const submit = () => {
    const draft = serializeDraft(editor.getEditorState());
    if (!draft.text) return;
    if (!onSubmit(draft)) return;
    editor.update(() => $getRoot().clear());
  };

  // Commands are registered once; read the latest closures through refs so a
  // re-render doesn't tear down and rebind the editor listeners.
  const submitRef = useRef(submit);
  submitRef.current = submit;
  const newChatRef = useRef(onNewChat);
  newChatRef.current = onNewChat;

  useEffect(() => {
    const unbindEnter = editor.registerCommand(
      KEY_ENTER_COMMAND,
      (e) => {
        // Shift+Enter inserts a newline. LOW priority so an open mention or
        // command menu consumes Enter to pick the highlighted item first.
        if (e?.shiftKey) return false;
        e?.preventDefault();
        submitRef.current();
        return true;
      },
      COMMAND_PRIORITY_LOW,
    );
    const unbindSlash = editor.registerNodeTransform(
      BeautifulMentionNode,
      (node) => applySlashCommand(node, newChatRef.current),
    );
    const unbindEmpty = editor.registerUpdateListener(({ editorState }) => {
      setIsEmpty(serializeDraft(editorState).text.length === 0);
    });

    return () => {
      unbindEnter();
      unbindSlash();
      unbindEmpty();
    };
  }, [editor]);

  return { isEmpty, submit };
}

/** Append dictated text at the end of the document, after any existing draft. */
export function useTranscriptInsert() {
  const [editor] = useLexicalComposerContext();

  return (text: string) => {
    editor.update(() => {
      const root = $getRoot();
      root.selectEnd();
      const selection = $getSelection();
      if (!$isRangeSelection(selection)) return;
      const needsSpace = root.getTextContent().trim().length > 0;
      selection.insertText(needsSpace ? ` ${text}` : text);
    });
  };
}

/** Focus the editor and type `@` so the mention menu opens. */
export function useMentionTrigger() {
  const [editor] = useLexicalComposerContext();

  return () => {
    editor.focus();
    editor.update(() => {
      const root = $getRoot();
      root.selectEnd();
      const selection = $getSelection();
      if (!$isRangeSelection(selection)) return;
      const trailing = root.getTextContent();
      const needsSpace = trailing.length > 0 && !/\s$/.test(trailing);
      selection.insertText(needsSpace ? " @" : "@");
    });
  };
}

/**
 * Seed chips for artifacts deep-linked via `?ref=`. Runs once: after mount the
 * editor owns the attachment set, so re-running would resurrect a chip the
 * user deliberately deleted.
 */
export function useSeedReferences(references: ArtifactReference[]): void {
  const { insertMention } = useBeautifulMentions();
  const seeded = useRef(false);

  useEffect(() => {
    if (seeded.current || references.length === 0) return;
    seeded.current = true;
    for (const ref of references) {
      insertMention({
        trigger: "@",
        value: ref.title,
        data: { kind: "artifact", id: ref.artifactId, sub: "" },
        focus: false,
      });
    }
  }, [references, insertMention]);
}
