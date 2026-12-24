import type { CitationTarget } from "@renkonos/core/domain";
import {
  type MarkdownComponents,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@renkonos/ui";
import { Link } from "@tanstack/react-router";
import { useArtifactPassage } from "~/hooks/use-artifact-passage";
import { passageHash } from "~/lib/cited-passage";
import { useAppState } from "~/providers/app-state";
import { parseCitationHref } from "./citation-links";
import { useChatArtifact } from "./use-chat-artifact";

type CitationChipProps = CitationTarget & { label: string };

export const ARTIFACT_LIST_SEARCH = {
  q: "",
  repo: "",
  view: "list",
  page: 1,
  limit: 25,
} as const;

/** The quote is plain text, so Markdown heading marks would only be noise. */
const HEADING_MARKS = /^#{1,6}\s+/gm;

type CitedPassageProps = CitationTarget & { title: string };

/** Mounts when the tooltip opens, so a passage is read only on demand. */
function CitedPassage({ artifactId, chunkIndex, title }: CitedPassageProps) {
  const { workspaceId } = useAppState();
  const passage = useArtifactPassage({ workspaceId, artifactId, chunkIndex });
  return (
    <span className="flex flex-col gap-1.5">
      <span className="font-medium">{title}</span>
      {passage && (
        <span className="line-clamp-6 whitespace-pre-line text-muted-foreground">
          {passage.replace(HEADING_MARKS, "").trim()}
        </span>
      )}
    </span>
  );
}

/** Inline source chip: the ordinal in the text, the cited words on hover. */
function CitationChip({ artifactId, chunkIndex, label }: CitationChipProps) {
  const { workspaceId } = useAppState();
  const title = useChatArtifact(artifactId)?.title ?? "Source";
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Link
            to="/w/$workspaceId/artifacts/$artifactId"
            params={{ workspaceId, artifactId }}
            search={ARTIFACT_LIST_SEARCH}
            hash={passageHash(chunkIndex)}
            aria-label={`Source ${label}: ${title}, passage ${chunkIndex + 1}`}
            data-citation={`${artifactId}#${chunkIndex}`}
            className="mx-0.5 inline-flex h-[1.35em] min-w-[1.35em] -translate-y-px items-center justify-center rounded-full border border-primary/40 bg-primary/10 px-1.5 align-middle font-mono text-[0.7em] font-medium text-primary no-underline transition-colors hover:bg-primary/20"
          >
            {label}
          </Link>
        }
      />
      <TooltipContent
        side="top"
        className="max-w-sm border border-border bg-popover px-3 py-2.5 text-left text-xs leading-relaxed text-popover-foreground shadow-md [&>[aria-hidden]]:hidden"
      >
        <CitedPassage
          artifactId={artifactId}
          chunkIndex={chunkIndex}
          title={title}
        />
      </TooltipContent>
    </Tooltip>
  );
}

/** Markdown `a` override: chip links become chips, the rest stay links. */
const CitationAnchor: NonNullable<MarkdownComponents["a"]> = ({
  href,
  children,
  node: _node,
  ...props
}) => {
  const target = parseCitationHref(href);
  return target ? (
    <CitationChip {...target} label={String(children)} />
  ) : (
    <a href={href} {...props}>
      {children}
    </a>
  );
};

/** Chat markdown overrides; stable, so memoised blocks are not re-rendered. */
export const CHAT_MARKDOWN_COMPONENTS: MarkdownComponents = {
  a: CitationAnchor,
};
