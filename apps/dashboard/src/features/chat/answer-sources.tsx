import { Link } from "@tanstack/react-router";
import { useAppState } from "~/providers/app-state";
import { ARTIFACT_LIST_SEARCH } from "./citation-chip";
import { citedArtifactIds } from "./citation-links";
import { useChatArtifact } from "./use-chat-artifact";

type SourceLinkProps = { artifactId: string; ordinal: number };

function SourceLink({ artifactId, ordinal }: SourceLinkProps) {
  const { workspaceId } = useAppState();
  const title = useChatArtifact(artifactId)?.title ?? "Source";
  return (
    <Link
      to="/w/$workspaceId/artifacts/$artifactId"
      params={{ workspaceId, artifactId }}
      search={ARTIFACT_LIST_SEARCH}
      title={title}
      className="flex max-w-64 items-center gap-1.5 rounded-md border border-border/60 px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="font-mono text-[11px] tabular-nums">{ordinal}</span>
      <span className="truncate text-foreground/90">{title}</span>
    </Link>
  );
}

type AnswerSourcesProps = { text: string };

/** What the numbers in the answer stand for, readable without a hover. */
export function AnswerSources({ text }: AnswerSourcesProps) {
  const ids = citedArtifactIds(text);
  return ids.length === 0 ? null : (
    <ol aria-label="Sources" className="flex flex-wrap gap-1.5">
      {ids.map((artifactId, i) => (
        <li key={artifactId}>
          <SourceLink artifactId={artifactId} ordinal={i + 1} />
        </li>
      ))}
    </ol>
  );
}
