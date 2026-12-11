import {
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@renkonos/ui";
import { Share2 } from "lucide-react";
import type { ReactNode } from "react";

type GraphEmptyContentProps = {
  /** Optional CTA (e.g. “Add sources” on the overview panel). */
  action?: ReactNode;
  titleClassName?: string;
};

/** Shared empty copy for the graph canvas and overview Graph card. */
export const GraphEmptyContent = ({
  action,
  titleClassName,
}: GraphEmptyContentProps) => (
  <>
    <EmptyHeader>
      <EmptyMedia variant="icon">
        <Share2 aria-hidden />
      </EmptyMedia>
      <EmptyTitle className={titleClassName}>No graph data</EmptyTitle>
      <EmptyDescription>
        Ingest content or run extraction to add entities and relations.
      </EmptyDescription>
    </EmptyHeader>
    {action ? <EmptyContent>{action}</EmptyContent> : null}
  </>
);
