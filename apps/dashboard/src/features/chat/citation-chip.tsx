import type { CitationTarget } from "@renkonos/core/domain";
import {
  type MarkdownComponents,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@renkonos/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useAppState } from "~/providers/app-state";
import { getArtifact } from "~/server/services";
import { parseCitationHref } from "./citation-links";

type CitationChipProps = CitationTarget & { label: string };

const ARTIFACT_LIST_SEARCH = {
  q: "",
  repo: "",
  view: "list",
  page: 1,
  limit: 25,
} as const;

/** Inline source chip: the ordinal in the text, the title on hover. */
function CitationChip({ artifactId, chunkIndex, label }: CitationChipProps) {
  const { workspaceId } = useAppState();
  const { data: artifact } = useQuery({
    queryKey: ["chat-citation", workspaceId, artifactId],
    queryFn: () => getArtifact({ data: { workspaceId, artifactId } }),
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
  });
  const title = artifact?.title ?? "Source";
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Link
            to="/w/$workspaceId/artifacts/$artifactId"
            params={{ workspaceId, artifactId }}
            search={ARTIFACT_LIST_SEARCH}
            aria-label={`Source ${label}: ${title}, passage ${chunkIndex + 1}`}
            data-citation={`${artifactId}#${chunkIndex}`}
            className="mx-0.5 inline-flex h-[1.35em] min-w-[1.35em] -translate-y-px items-center justify-center rounded-full border border-primary/40 bg-primary/10 px-1.5 align-middle font-mono text-[0.7em] font-medium text-primary no-underline transition-colors hover:bg-primary/20"
          >
            {label}
          </Link>
        }
      />
      <TooltipContent side="top">
        {title} · passage {chunkIndex + 1}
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
