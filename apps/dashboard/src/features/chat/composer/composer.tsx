import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import { HistoryPlugin } from "@lexical/react/LexicalHistoryPlugin";
import { RichTextPlugin } from "@lexical/react/LexicalRichTextPlugin";
import type { ArtifactReference } from "@renkonos/core";
import {
  BeautifulMentionNode,
  type BeautifulMentionsItem,
  BeautifulMentionsPlugin,
} from "lexical-beautiful-mentions";
import type React from "react";
import { useRef } from "react";
import type { StarterContext } from "../load-chat-data";
import { MicButton } from "../voice/mic-button";
import { ComposerActionBar } from "./composer-action-bar";
import { ComposerMenu, ComposerMenuItem } from "./composer-menu";
import { COMPOSER_SURFACE } from "./composer-surface";
import { useMentionSearch } from "./mention-search";
import type { ComposerDraft } from "./serialize";
import { filterSlashCommands, type SlashCommand } from "./slash-commands";
import {
  useComposerEditor,
  useMentionTrigger,
  useSeedReferences,
  useTranscriptInsert,
} from "./use-composer-editor";
import { useEscapeToStop } from "./use-escape-to-stop";

export type ComposerProps = {
  /**
   * Called with the serialized draft — text plus the artifact chips in it.
   * Returns `false` to refuse it, which keeps the draft in the editor.
   */
  onSend: (draft: ComposerDraft) => boolean;
  /** Whether a stream is currently in progress. */
  isBusy: boolean;
  /** Called when the user requests to stop the active stream. */
  onStop: () => void;
  /** Workspace scope for the `@`-mention search. */
  workspaceId: string;
  /** Drives the `/` menu's prompt templates. */
  starterContext: StarterContext;
  /** Artifacts to seed as chips (from the `?ref=` deep-link). */
  initialReferences?: ArtifactReference[];
  /** Backs the `/new-chat` command. Omit to leave the command inert. */
  onNewChat?: () => void;
  /** The model control. */
  modelSlot?: React.ReactNode;
  /** Optional controls beside the model (e.g. context use, voice). */
  trailingSlot?: React.ReactNode;
  /** Optional block above the input (e.g. expanded context usage). */
  headerSlot?: React.ReactNode;
  /** Show the push-to-talk mic button (STT sidecar configured). */
  enableDictation?: boolean;
  disabled?: boolean;
  placeholder?: string;
};

/**
 * Chip styling for the two triggers. `@` chips are the app's mono/outline
 * idiom; `/` chips are never seen — the node transform removes them in the
 * same update that inserts them — but need a class so they don't flash
 * unstyled.
 */
const MENTION_THEME = {
  "@": "mx-0.5 rounded-sm border border-primary/30 bg-primary/10 px-1 py-px font-mono text-primary",
  "@Focused": "ring-2 ring-ring",
  "/": "opacity-0",
};

/**
 * A `/` command rides the same item shape as an `@` mention; the node
 * transform reads `op` back off the inserted node. `prompt` is omitted rather
 * than set to `undefined` — the library's item data type has no `undefined`
 * member, and an absent key round-trips through the node cleanly.
 */
const slashItem = (command: SlashCommand): BeautifulMentionsItem => ({
  value: command.label,
  hint: command.hint,
  op: command.kind === "template" ? "fill" : command.action,
  ...(command.kind === "template" ? { prompt: command.prompt } : {}),
});

const PLACEHOLDER = "Ask RenkonOS anything. @ to reference, / for prompts";

type EditorProps = Omit<
  ComposerProps,
  "onSend" | "workspaceId" | "headerSlot"
> & {
  onSubmit: (draft: ComposerDraft) => boolean;
};

/**
 * Lives inside `LexicalComposer` so it can reach the editor. Owns the submit
 * path, the `?ref=` seed, and the action bar.
 */
function Editor({
  onSubmit,
  onNewChat,
  onStop,
  initialReferences,
  isBusy,
  disabled,
  modelSlot,
  trailingSlot,
  enableDictation,
}: EditorProps) {
  const { isEmpty, submit } = useComposerEditor({ onSubmit, onNewChat });
  const insertTranscript = useTranscriptInsert();
  const triggerMention = useMentionTrigger();
  useSeedReferences(initialReferences ?? []);

  return (
    <ComposerActionBar
      modelSlot={modelSlot}
      trailingSlot={trailingSlot}
      micButton={
        enableDictation ? <MicButton onTranscript={insertTranscript} /> : null
      }
      isBusy={isBusy}
      canSend={!isEmpty && !isBusy && !disabled}
      onStop={onStop}
      onSubmit={submit}
      onAttach={triggerMention}
    />
  );
}

/**
 * Chat composer, built on Lexical so `@` mentions are atomic nodes rather than
 * a regex over a textarea. One surface: optional context header, input, then
 * the action rail.
 */
export function Composer(props: ComposerProps) {
  const { workspaceId, starterContext, onSend, placeholder, headerSlot } =
    props;
  const searchMentions = useMentionSearch(workspaceId);
  const surfaceRef = useRef<HTMLDivElement>(null);
  useEscapeToStop(surfaceRef, props.isBusy, props.onStop);

  const onSearch = async (
    trigger: string,
    query?: string | null,
  ): Promise<BeautifulMentionsItem[]> =>
    trigger === "/"
      ? filterSlashCommands(starterContext, query ?? "").map(slashItem)
      : searchMentions(query ?? null);

  return (
    <LexicalComposer
      initialConfig={{
        namespace: "renkonos-composer",
        nodes: [BeautifulMentionNode],
        theme: { beautifulMentions: MENTION_THEME },
        onError: (error) => {
          throw error;
        },
      }}
    >
      <div ref={surfaceRef} className={COMPOSER_SURFACE}>
        {headerSlot}
        <div className="relative px-4 pt-3 pb-2">
          <RichTextPlugin
            contentEditable={
              <ContentEditable
                aria-label="Message"
                className="max-h-48 min-h-10 w-full overflow-y-auto text-base leading-relaxed outline-none sm:text-sm"
              />
            }
            placeholder={
              <div className="pointer-events-none absolute inset-x-4 top-3 truncate text-base leading-relaxed text-muted-foreground sm:text-sm">
                {placeholder ?? PLACEHOLDER}
              </div>
            }
            ErrorBoundary={LexicalErrorBoundary}
          />
        </div>
        <HistoryPlugin />
        <BeautifulMentionsPlugin
          triggers={["@", "/"]}
          onSearch={onSearch}
          menuComponent={ComposerMenu}
          menuItemComponent={ComposerMenuItem}
          menuAnchorClassName="relative"
        />
        <Editor {...props} onSubmit={onSend} />
      </div>
    </LexicalComposer>
  );
}
