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
import type { StarterContext } from "../load-chat-data";
import { MicButton } from "../voice/mic-button";
import { ComposerActionBar } from "./composer-action-bar";
import { ComposerMenu, ComposerMenuItem } from "./composer-menu";
import { ComposerStatusStrip } from "./composer-status-strip";
import { useMentionSearch } from "./mention-search";
import type { ComposerDraft } from "./serialize";
import { filterSlashCommands, type SlashCommand } from "./slash-commands";
import {
  useComposerEditor,
  useMentionTrigger,
  useSeedReferences,
  useTranscriptInsert,
} from "./use-composer-editor";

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
  /** Sources already attached in the thread (status strip). */
  threadSources?: ArtifactReference[];
  /** Backs the `/new-chat` command. Omit to leave the command inert. */
  onNewChat?: () => void;
  /** Optional slot rendered beside the Agent badge (e.g. model picker). */
  leadingSlot?: React.ReactNode;
  /** Optional controls rendered on the right of the action bar (e.g. voice). */
  trailingSlot?: React.ReactNode;
  /** Optional control before attach (e.g. context-usage ring). */
  contextSlot?: React.ReactNode;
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

const PLACEHOLDER =
  "Ask RenkonOS anything…  @ to reference, / for prompts and commands";

type EditorProps = Omit<
  ComposerProps,
  "onSend" | "workspaceId" | "headerSlot" | "threadSources"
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
  leadingSlot,
  trailingSlot,
  contextSlot,
  enableDictation,
}: EditorProps) {
  const { isEmpty, submit } = useComposerEditor({ onSubmit, onNewChat });
  const insertTranscript = useTranscriptInsert();
  const triggerMention = useMentionTrigger();
  useSeedReferences(initialReferences ?? []);

  return (
    <ComposerActionBar
      leadingSlot={leadingSlot}
      trailingSlot={trailingSlot}
      contextSlot={contextSlot}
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
 * a regex over a textarea. Multi-section card: optional context header, input,
 * status strip, then the action rail.
 */
export function Composer(props: ComposerProps) {
  const {
    workspaceId,
    starterContext,
    onSend,
    placeholder,
    headerSlot,
    threadSources = [],
  } = props;
  const searchMentions = useMentionSearch(workspaceId);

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
      <div className="relative overflow-hidden rounded-xl border border-border/45 bg-card shadow-sm">
        {headerSlot}
        <ComposerStatusStrip
          workspaceId={workspaceId}
          isBusy={props.isBusy}
          sources={threadSources}
          onStop={props.onStop}
        />
        <div className="relative px-4 pt-3 pb-2">
          <RichTextPlugin
            contentEditable={
              <ContentEditable
                aria-label="Message"
                className="max-h-48 min-h-[40px] w-full overflow-y-auto text-sm leading-relaxed outline-none"
              />
            }
            placeholder={
              <div className="pointer-events-none absolute top-3 left-4 text-sm text-muted-foreground">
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
        <div className="border-t border-border/50">
          <Editor {...props} onSubmit={onSend} />
        </div>
      </div>
    </LexicalComposer>
  );
}
