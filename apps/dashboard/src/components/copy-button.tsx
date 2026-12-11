import { Button, copyToClipboard } from "@renkonos/ui";
import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";

const RESET_MS = 1500;

type CopyButtonProps = {
  value: string;
  label: string;
  size?: "sm" | "icon-xs";
  /** When set, render label text beside the icon (e.g. "Copy"). */
  showLabel?: boolean;
  onCopied?: () => void;
};

/** Ghost copy control with a short Check flash after write. */
export function CopyButton({
  value,
  label,
  size = "icon-xs",
  showLabel = false,
  onCopied,
}: CopyButtonProps) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), RESET_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  return (
    <Button
      type="button"
      variant={showLabel ? "outline" : "ghost"}
      size={showLabel ? "sm" : size}
      aria-label={copied ? `${label} copied` : `Copy ${label}`}
      onClick={async () => {
        const ok = await copyToClipboard(value);
        if (ok) {
          setCopied(true);
          onCopied?.();
        }
      }}
    >
      {copied ? (
        <Check className="size-3.5 text-primary" aria-hidden />
      ) : (
        <Copy className="size-3.5" aria-hidden />
      )}
      {showLabel ? "Copy" : null}
    </Button>
  );
}
