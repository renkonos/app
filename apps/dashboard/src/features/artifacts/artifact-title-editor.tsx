import { Button, cn, Input } from "@renkonos/ui";
import { Check, Pencil, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

interface ArtifactTitleEditorProps {
  title: string;
  /** Rendered heading text — differs from `title` for path-derived headings. */
  heading: string;
  headingClassName?: string;
  /** Native `title` tooltip for the heading, usually the full source path. */
  tooltip?: string;
  /**
   * Absent for artifacts whose heading is derived from a source path rather
   * than the title itself; editing those in place would rename something the
   * heading isn't showing.
   */
  onRename?: (title: string) => Promise<boolean>;
}

type HeadingProps = {
  heading: string;
  className?: string;
  tooltip?: string;
};

const Heading = ({ heading, className, tooltip }: HeadingProps) => (
  <h1 id="artifact-heading" className={className} title={tooltip}>
    {heading}
  </h1>
);

type TitleFieldProps = {
  draft: string;
  saving: boolean;
  className?: string;
  onDraftChange: (next: string) => void;
  onCommit: () => void;
  onCancel: () => void;
};

/** The editing state: an input plus explicit confirm/cancel controls. */
const TitleField = ({
  draft,
  saving,
  className,
  onDraftChange,
  onCommit,
  onCancel,
}: TitleFieldProps) => {
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => inputRef.current?.select(), []);

  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <Input
        ref={inputRef}
        value={draft}
        disabled={saving}
        aria-label="Artifact title"
        onChange={(e) => onDraftChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onCommit();
          }
          if (e.key === "Escape") {
            e.preventDefault();
            onCancel();
          }
        }}
        // Deliberately no commit-on-blur: it would fight the Cancel button's
        // own blur. Enter, Escape and the two buttons cover every exit.
        className={cn("h-auto py-1", className)}
      />
      <Button
        variant="ghost"
        size="icon"
        aria-label="Save title"
        disabled={saving}
        onClick={onCommit}
        className="shrink-0"
      >
        <Check className="size-4" aria-hidden />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Cancel rename"
        disabled={saving}
        onClick={onCancel}
        className="shrink-0"
      >
        <X className="size-4" aria-hidden />
      </Button>
    </div>
  );
};

/**
 * Artifact heading that turns into an input in place.
 *
 * Renaming is a plain column update (no re-chunk/embed/extract), so this saves
 * in milliseconds and needs no loading treatment beyond disabling the field
 * while the request is out.
 */
export const ArtifactTitleEditor = ({
  title,
  heading,
  headingClassName,
  tooltip,
  onRename,
}: ArtifactTitleEditorProps) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(title);
  const [saving, setSaving] = useState(false);

  // A rename from elsewhere must not leave a stale draft behind.
  useEffect(() => {
    if (!editing) setDraft(title);
  }, [title, editing]);

  const cancel = () => {
    setDraft(title);
    setEditing(false);
  };

  const commit = async () => {
    const next = draft.trim();
    if (next.length === 0 || next === title) return cancel();
    setSaving(true);
    const ok = await onRename?.(next);
    setSaving(false);
    if (ok) setEditing(false);
  };

  if (!onRename) {
    return (
      <Heading
        heading={heading}
        className={headingClassName}
        tooltip={tooltip}
      />
    );
  }

  if (editing) {
    return (
      <TitleField
        draft={draft}
        saving={saving}
        className={headingClassName}
        onDraftChange={setDraft}
        onCommit={() => void commit()}
        onCancel={cancel}
      />
    );
  }

  return (
    <div className="group flex min-w-0 items-center gap-2">
      <Heading
        heading={heading}
        className={headingClassName}
        tooltip={tooltip}
      />
      <Button
        variant="ghost"
        size="icon"
        aria-label={`Rename ${title}`}
        onClick={() => setEditing(true)}
        className="shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
      >
        <Pencil className="size-4" aria-hidden />
      </Button>
    </div>
  );
};
