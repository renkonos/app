import { copyToClipboard, MetaLabel } from "@renkonos/ui";
import { Check, Copy } from "lucide-react";
import * as React from "react";

const RESET_MS = 1200;

export type CopyIdRowProps = {
  id: string;
  /** Used in the button's accessible label, e.g. "Copy entity ID". */
  noun?: string;
};

/**
 * The `ID  <hash>  [copy]` row shared by the entity and graph-node detail
 * sheets. Both had their own copy, so a fix to one silently left the other
 * behind.
 *
 * The reset timer is cleared on unmount: copying then closing the sheet
 * used to leave a `setCopied` scheduled against a gone component.
 */
export function CopyIdRow({ id, noun = "ID" }: CopyIdRowProps) {
  const [copied, setCopied] = React.useState(false);

  React.useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), RESET_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  return (
    <button
      type="button"
      onClick={async () => {
        const ok = await copyToClipboard(id);
        if (ok) setCopied(true);
      }}
      className="group flex w-fit items-center gap-2 transition-colors hover:text-foreground"
      aria-label={`Copy ${noun}`}
    >
      <MetaLabel>ID</MetaLabel>
      <span className="font-mono text-[11px] text-muted-foreground group-hover:text-foreground">
        {id}
      </span>
      {copied ? (
        <Check className="size-3 text-green-500" aria-hidden />
      ) : (
        <Copy
          className="size-3 text-muted-foreground/60 group-hover:text-foreground"
          aria-hidden
        />
      )}
      {/* Announced instead of mutating the button's own label, which a
          screen reader would not re-read on press. */}
      <span className="sr-only" role="status" aria-live="polite">
        {copied ? "Copied" : ""}
      </span>
    </button>
  );
}
