import {
  RenkonSpinner,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@renkonos/ui";
import { TriangleAlert } from "lucide-react";

type EntityDetailFallbackProps = {
  state: "loading" | "error" | "missing";
  message?: string;
  /** Rendered in the shell inspector, outside any `Sheet` root. */
  docked?: boolean;
};

const COPY = {
  loading: {
    title: "Loading entity…",
    body: null,
  },
  error: {
    title: "Couldn't load this entity",
    body: "The request failed. Close this panel and try again.",
  },
  missing: {
    title: "Entity not found",
    body: "It may have been merged into another entity or removed from this workspace.",
  },
} as const;

type FallbackHeaderProps = {
  readonly title: string;
  readonly body: string | null;
};

/** Plain header for the docked inspector — `Sheet*` parts need a `Sheet` root. */
const DockedHeader = ({ title, body }: FallbackHeaderProps) => (
  <header className="flex flex-col gap-1.5 border-b border-border/50 p-4">
    <h3 className="font-display text-xl font-semibold tracking-tight">
      {title}
    </h3>
    {body ? <p className="text-sm text-muted-foreground">{body}</p> : null}
  </header>
);

const SheetFallbackHeader = ({ title, body }: FallbackHeaderProps) => (
  <SheetHeader className="border-b border-border/50 pr-10">
    <SheetTitle className="font-display text-xl font-semibold tracking-tight">
      {title}
    </SheetTitle>
    {body ? (
      <SheetDescription>{body}</SheetDescription>
    ) : (
      <SheetDescription className="sr-only">
        Loading entity detail
      </SheetDescription>
    )}
  </SheetHeader>
);

/**
 * Every sheet state renders a real `SheetTitle` — the previous
 * `isPending ? … : entity ? … : null` chain could leave an open, nameless,
 * empty panel on a failed query or a stale `?entity=` deep link.
 */
export const EntityDetailFallback = ({
  state,
  message,
  docked = false,
}: EntityDetailFallbackProps) => {
  const copy = COPY[state];
  return (
    <>
      {docked ? (
        <DockedHeader title={copy.title} body={copy.body} />
      ) : (
        <SheetFallbackHeader title={copy.title} body={copy.body} />
      )}
      <div
        className="flex flex-1 items-center justify-center p-6"
        role="status"
        aria-live="polite"
      >
        {state === "loading" ? (
          <RenkonSpinner className="size-5 text-muted-foreground" aria-hidden />
        ) : (
          <div className="flex flex-col items-center gap-2 text-center">
            <TriangleAlert
              className="size-5 text-muted-foreground"
              aria-hidden
            />
            {message ? (
              <p className="max-w-xs text-xs text-muted-foreground">
                {message}
              </p>
            ) : null}
          </div>
        )}
      </div>
    </>
  );
};
