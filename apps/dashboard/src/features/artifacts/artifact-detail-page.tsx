import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CodeBlock,
  CodeBlockCode,
  cn,
  DocumentIcon,
  GraphIcon,
  IdChip,
  Markdown,
  MetaLabel,
  SegmentedControl,
  type SegmentedControlOption,
} from "@renkonos/ui";
import {
  ClientOnly,
  Link,
  useLocation,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import {
  Download,
  Info,
  MessageSquarePlus,
  Pencil,
  Trash2,
} from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { CopyButton } from "~/components/copy-button";
import { useArtifactPassage } from "~/hooks/use-artifact-passage";
import { useViewer } from "~/hooks/use-viewer";
import { useShellView } from "~/layout/shell/workbench-views";
import { parsePassageHash } from "~/lib/cited-passage";
import {
  displayArtifactTypeFor,
  isCodeLanguage,
  languageFromPath,
  sourcePathFromArtifact,
  sourcePathSegments,
} from "~/lib/code-language";
import {
  createConversation,
  deleteArtifact,
  enqueueUpdateArtifact,
  updateArtifactFields,
} from "~/server/services";
import type { ArtifactDetail } from "~/server/services/dto";
import { ArtifactDetailMeta } from "./artifact-detail-meta";
import { ArtifactGraphPanel } from "./artifact-graph-panel";
import { ArtifactSourceBreadcrumbs } from "./artifact-source-breadcrumbs";
import { ArtifactTitleEditor } from "./artifact-title-editor";
import { CitedPassageView } from "./cited-passage-view";

type ContentView = "markdown" | "code" | "raw" | "pdf";

/** Lazy: pdfjs is heavy and most artifacts aren't PDFs. */
const ArtifactPdfView = lazy(() => import("./artifact-pdf-view"));

/** Lazy: CM6 is light but no reason to ship it on routes that never edit. */
const ArtifactContentEditor = lazy(() => import("./artifact-content-editor"));

/** Raw-file serve route for the artifact's persisted original (#197). */
const originalUrl = (
  artifactId: string,
  workspaceId: string,
  download?: boolean,
): string =>
  `/api/artifacts/${artifactId}/original?workspace=${encodeURIComponent(workspaceId)}${download ? "&download=1" : ""}`;

/**
 * Update + delete mutations for an artifact. Update enqueues a
 * `kind:"update"` ingestion job (re-chunk/embed/extract in place) and
 * invalidates the route so the new content shows once the worker finishes;
 * delete cascades the artifact and navigates back to the list. Mirrors the
 * local-hook style of `useReferenceInChat`.
 */
function useArtifactMutations(workspaceId: string, artifactId: string) {
  const router = useRouter();
  const navigate = useNavigate();
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const save = async (content: string): Promise<boolean> => {
    if (saving) return false;
    setSaving(true);
    try {
      const result = await enqueueUpdateArtifact({
        data: { workspaceId, artifactId, content },
      });
      if (!result.ok) {
        toast.error("Update failed", { description: result.error.message });
        return false;
      }
      toast.success(
        result.deduped
          ? "No changes — content is identical"
          : "Update queued; re-processing content",
      );
      await router.invalidate();
      return true;
    } catch (err) {
      toast.error("Update failed", {
        description: err instanceof Error ? err.message : String(err),
      });
      return false;
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (deleting) return;
    setDeleting(true);
    try {
      const result = await deleteArtifact({
        data: { workspaceId, artifactId },
      });
      if (!result.deleted) {
        toast.error("Artifact not found");
        setDeleting(false);
        return;
      }
      toast.success(
        result.orphanEntities > 0
          ? `Artifact deleted; ${result.orphanEntities} orphan entities removed`
          : "Artifact deleted",
      );
      await navigate({
        to: "/w/$workspaceId/artifacts",
        params: { workspaceId },
        search: (prev) => prev,
      });
    } catch (err) {
      toast.error("Delete failed", {
        description: err instanceof Error ? err.message : String(err),
      });
      setDeleting(false);
    }
  };

  return { saving, deleting, save, remove };
}

/**
 * In-place rename. Kept out of `useArtifactMutations` because it shares none
 * of its state: unlike `save`, this never enqueues an ingestion job — the body
 * is untouched, so there is nothing to re-chunk or re-embed and the change
 * lands as soon as the route revalidates.
 */
function useArtifactRename(workspaceId: string, artifactId: string) {
  const router = useRouter();
  return async (title: string): Promise<boolean> => {
    try {
      await updateArtifactFields({ data: { workspaceId, artifactId, title } });
      toast.success("Renamed");
      await router.invalidate();
      return true;
    } catch (err) {
      toast.error("Rename failed", {
        description: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  };
}

/** Open a fresh chat with `artifactId` pre-attached as a reference. */
function useReferenceInChat(workspaceId: string, artifactId: string) {
  const navigate = useNavigate();
  const [referencing, setReferencing] = useState(false);
  const referenceInChat = async () => {
    if (referencing) return;
    setReferencing(true);
    try {
      const conv = await createConversation({ data: { workspaceId } });
      await navigate({
        to: "/w/$workspaceId/chat",
        params: { workspaceId },
        search: { conversation: conv.id, ref: artifactId },
      });
    } catch (err) {
      toast.error("Failed to open chat", {
        description: err instanceof Error ? err.message : String(err),
      });
      setReferencing(false);
    }
  };
  return { referencing, referenceInChat };
}

type ArtifactHeaderActionsProps = {
  referencing: boolean;
  onReference: () => void;
  editing: boolean;
  onEdit: () => void;
  deleting: boolean;
  onDelete: () => void;
};

/** Reference-in-chat, update-content, and delete actions for the detail header. */
const ArtifactHeaderActions = ({
  referencing,
  onReference,
  editing,
  onEdit,
  deleting,
  onDelete,
}: ArtifactHeaderActionsProps) => (
  <div className="flex shrink-0 items-center gap-2">
    <Button
      variant="outline"
      size="sm"
      onClick={onReference}
      disabled={referencing}
    >
      <MessageSquarePlus className="size-4" aria-hidden />
      {referencing ? "Opening…" : "Reference in chat"}
    </Button>
    <Button variant="outline" size="sm" onClick={onEdit} disabled={editing}>
      <Pencil className="size-4" aria-hidden />
      Update content
    </Button>
    <AlertDialog>
      <AlertDialogTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            className="text-destructive hover:text-destructive"
            disabled={deleting}
          />
        }
      >
        <Trash2 className="size-4" aria-hidden />
        {deleting ? "Deleting…" : "Delete"}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete this artifact?</AlertDialogTitle>
          <AlertDialogDescription>
            This removes the artifact and its chunks, embeddings, and evidence.
            Entities left with no other source are cleaned up too. This cannot
            be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={onDelete}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>
);

type ContentEditorProps = {
  draft: string;
  onDraftChange: (next: string) => void;
  saving: boolean;
  onSave: () => void;
  onCancel: () => void;
  language: string | null;
  /** Markdown artifacts get a Source/Preview toggle; code artifacts don't. */
  isMarkdown: boolean;
};

type EditorMode = "source" | "preview";

const editorModeOptions: readonly SegmentedControlOption<EditorMode>[] = [
  { value: "source", label: "Source" },
  { value: "preview", label: "Preview" },
];

/**
 * In-place content editor: CM6 (`ArtifactContentEditor`) seeded with the
 * artifact's content, syntax-highlighted and line-numbered. Markdown
 * artifacts get a Source/Preview toggle that renders the live draft
 * through the existing `Markdown` component, read-only — no second
 * rendering engine.
 */
const ContentEditor = ({
  draft,
  onDraftChange,
  saving,
  onSave,
  onCancel,
  language,
  isMarkdown,
}: ContentEditorProps) => {
  const [mode, setMode] = useState<EditorMode>("source");

  return (
    <div className="space-y-3">
      {isMarkdown && (
        <div className="flex justify-end">
          <SegmentedControl
            label="Editor view"
            value={mode}
            options={editorModeOptions}
            onChange={setMode}
            showLabels
          />
        </div>
      )}
      {mode === "preview" ? (
        <Markdown
          className={cn(
            "min-h-80 max-h-125 overflow-y-auto rounded-md border border-border/60 bg-muted/10 p-4",
            "typeset-docs",
          )}
        >
          {draft}
        </Markdown>
      ) : (
        <Suspense
          fallback={
            <p className="text-sm text-muted-foreground">Loading editor…</p>
          }
        >
          <ArtifactContentEditor
            value={draft}
            onChange={onDraftChange}
            // Path-less artifacts (no `.md`/`.mdx` extension to resolve a
            // language from) still default to the markdown Source/Preview
            // toggle above — give CM6 the same fallback so source view is
            // actually highlighted instead of plain text.
            language={isMarkdown ? (language ?? "markdown") : language}
            disabled={saving}
            onSave={onSave}
            onCancel={onCancel}
          />
        </Suspense>
      )}
      <div className="flex items-center justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button
          size="sm"
          onClick={onSave}
          disabled={saving || draft.trim().length === 0}
        >
          {saving ? "Saving…" : "Save changes"}
        </Button>
      </div>
    </div>
  );
};

type ArtifactHeaderProps = {
  artifact: ArtifactDetail;
  artifactId: string;
  workspaceId: string;
  referencing: boolean;
  onReference: () => void;
  editing: boolean;
  onEdit: () => void;
  deleting: boolean;
  onDelete: () => void;
  onRename: (title: string) => Promise<boolean>;
};

const ArtifactHeader = ({
  artifact,
  artifactId,
  workspaceId,
  referencing,
  onReference,
  editing,
  onEdit,
  deleting,
  onDelete,
  onRename,
}: ArtifactHeaderProps) => {
  const viewer = useViewer();
  const pathSegments = sourcePathSegments(artifact);
  const path = sourcePathFromArtifact(artifact);
  const heading =
    pathSegments && pathSegments.length > 1
      ? (pathSegments.at(-1) ?? artifact.title)
      : artifact.title;

  return (
    <section aria-labelledby="artifact-heading" className="space-y-2">
      {pathSegments ? (
        <ArtifactSourceBreadcrumbs
          workspaceId={workspaceId}
          segments={pathSegments}
        />
      ) : (
        <Link
          to="/w/$workspaceId/artifacts"
          params={{ workspaceId }}
          search={(prev) => prev}
          className="text-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 rounded inline-block"
        >
          ← Sources
        </Link>
      )}
      <div className="flex items-start justify-between gap-4">
        <ArtifactTitleEditor
          title={artifact.title}
          heading={heading}
          headingClassName={cn(
            "text-3xl font-bold tracking-tight",
            pathSegments && pathSegments.length > 1 && "font-mono text-2xl",
          )}
          tooltip={path ?? artifact.title}
          // Path-derived headings show a filename, not the title — renaming
          // there would edit something the heading isn't displaying.
          onRename={heading === artifact.title ? onRename : undefined}
        />
        <ArtifactHeaderActions
          referencing={referencing}
          onReference={onReference}
          editing={editing}
          onEdit={onEdit}
          deleting={deleting}
          onDelete={onDelete}
        />
      </div>
      <p className="text-muted-foreground flex items-center gap-2 flex-wrap">
        <span>
          {displayArtifactTypeFor({
            type: artifact.type,
            title: artifact.title,
            metadata: artifact.metadata,
            path,
          })}
        </span>
        <span>·</span>
        <IdChip>{artifact.id}</IdChip>
        {artifact.createdAt && (
          <>
            <span>·</span>
            <span suppressHydrationWarning>
              Created{" "}
              {new Date(artifact.createdAt).toLocaleDateString(viewer.locale, {
                timeZone: viewer.timeZone,
              })}
            </span>
          </>
        )}
      </p>
      <ArtifactDetailMeta workspaceId={workspaceId} artifactId={artifactId} />
    </section>
  );
};

type ArtifactDetailPageProps = {
  workspaceId: string;
  artifactId: string;
  artifact: ArtifactDetail;
};

const hasMetadata = ({ metadata }: ArtifactDetail): boolean =>
  typeof metadata === "object" &&
  metadata !== null &&
  Object.keys(metadata).length > 0;

type ArtifactMetadataPanelProps = {
  readonly artifact: ArtifactDetail;
  readonly workspaceId: string;
  readonly artifactId: string;
};

function ArtifactMetadataPanel({
  artifact,
  workspaceId,
  artifactId,
}: ArtifactMetadataPanelProps) {
  return (
    <div className="flex flex-col gap-4 p-3">
      <ArtifactDetailMeta workspaceId={workspaceId} artifactId={artifactId} />
      <div>
        <MetaLabel as="p" className="mb-1">
          Content hash
        </MetaLabel>
        <IdChip className="break-all">{artifact.contentHash}</IdChip>
      </div>
      {hasMetadata(artifact) && (
        <div>
          <MetaLabel as="p" className="mb-1">
            Metadata
          </MetaLabel>
          <CodeBlock className="max-h-75 overflow-y-auto">
            <CodeBlockCode
              code={JSON.stringify(artifact.metadata, null, 2)}
              language="json"
            />
          </CodeBlock>
        </div>
      )}
    </div>
  );
}

function useArtifactDetailViews(
  workspaceId: string,
  artifactId: string,
  artifact: ArtifactDetail,
) {
  const metaView = useMemo(
    () => ({
      title: "Metadata",
      icon: <Info className="size-3.5 shrink-0" aria-hidden />,
      body: (
        <ArtifactMetadataPanel
          artifact={artifact}
          workspaceId={workspaceId}
          artifactId={artifactId}
        />
      ),
    }),
    [artifact, workspaceId, artifactId],
  );

  const graphView = useMemo(
    () => ({
      title: "Graph",
      icon: <GraphIcon className="size-3.5 shrink-0" aria-hidden />,
      body: (
        <div className="p-2">
          <ArtifactGraphPanel
            workspaceId={workspaceId}
            artifactId={artifactId}
          />
        </div>
      ),
    }),
    [workspaceId, artifactId],
  );

  useShellView("artifactMeta", metaView);
  useShellView("artifactGraph", graphView);
}

export function ArtifactDetailPage({
  workspaceId,
  artifactId,
  artifact,
}: ArtifactDetailPageProps) {
  const { referencing, referenceInChat } = useReferenceInChat(
    workspaceId,
    artifact.id,
  );
  const { saving, deleting, save, remove } = useArtifactMutations(
    workspaceId,
    artifact.id,
  );
  const rename = useArtifactRename(workspaceId, artifact.id);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(artifact.content ?? "");

  const startEditing = () => {
    setDraft(artifact.content ?? "");
    setEditing(true);
  };
  const onSave = async () => {
    const ok = await save(draft);
    if (ok) setEditing(false);
  };

  useArtifactDetailViews(workspaceId, artifactId, artifact);

  return (
    <div className="flex flex-col gap-8">
      <ArtifactHeader
        artifact={artifact}
        artifactId={artifactId}
        workspaceId={workspaceId}
        referencing={referencing}
        onReference={() => void referenceInChat()}
        editing={editing}
        onEdit={startEditing}
        deleting={deleting}
        onDelete={() => void remove()}
        onRename={rename}
      />

      <ContentCard
        artifact={artifact}
        workspaceId={workspaceId}
        editing={editing}
        draft={draft}
        onDraftChange={setDraft}
        saving={saving}
        onSave={() => void onSave()}
        onCancel={() => setEditing(false)}
      />

      <div className="md:hidden">
        <ArtifactGraphPanel workspaceId={workspaceId} artifactId={artifactId} />
      </div>
    </div>
  );
}

type ContentCardProps = {
  artifact: ArtifactDetail;
  workspaceId: string;
  editing: boolean;
  draft: string;
  onDraftChange: (next: string) => void;
  saving: boolean;
  onSave: () => void;
  onCancel: () => void;
};

type ContentViewControlsProps = {
  view: ContentView;
  onViewChange: (view: ContentView) => void;
  isCode: boolean;
  isPdf: boolean;
  /** Attachment-disposition serve URL, or null when no original exists. */
  downloadUrl: string | null;
  /** Content to copy for the Code/Raw text views; null hides the button. */
  copyValue: string | null;
};

const contentViewOptions = (
  isCode: boolean,
  isPdf: boolean,
): readonly SegmentedControlOption<ContentView>[] => [
  ...(isPdf ? ([{ value: "pdf", label: "PDF" }] as const) : ([] as const)),
  isCode
    ? ({ value: "code", label: "Code" } as const)
    : ({ value: "markdown", label: "Markdown" } as const),
  { value: "raw", label: "Raw" },
];

/** View toggle (+ PDF option, copy, and download-original when bytes exist). */
const ContentViewControls = ({
  view,
  onViewChange,
  isCode,
  isPdf,
  downloadUrl,
  copyValue,
}: ContentViewControlsProps) => (
  <div className="flex items-center gap-2">
    <SegmentedControl
      label="Content view"
      value={view}
      options={contentViewOptions(isCode, isPdf)}
      onChange={onViewChange}
      showLabels
    />
    {copyValue && (view === "code" || view === "raw") && (
      <CopyButton value={copyValue} label="content" showLabel />
    )}
    {downloadUrl && (
      <Button variant="outline" size="sm" render={<a href={downloadUrl} />}>
        <Download className="size-4" aria-hidden />
        Download original
      </Button>
    )}
  </div>
);

/** The chosen view, and the passage that a citation link names in its hash. */
function useContentView(
  workspaceId: string,
  artifactId: string,
  initialView: ContentView,
) {
  const [view, setView] = useState(initialView);
  const chunkIndex = parsePassageHash(
    useLocation({ select: ({ hash }) => hash }),
  );
  const passage = useArtifactPassage({ workspaceId, artifactId, chunkIndex });
  // A passage is a piece of the extracted text, so show that, not the PDF.
  useEffect(() => {
    if (passage) setView((v) => (v === "pdf" ? "markdown" : v));
  }, [passage]);
  return { view, setView, passage };
}

/** The "Content" card: view toggle + payload, or the in-place editor. */
function ContentCard({
  artifact,
  workspaceId,
  editing,
  draft,
  onDraftChange,
  saving,
  onSave,
  onCancel,
}: ContentCardProps) {
  // Prefer metadata.path; fall back to slashy titles from HTTP repo ingest.
  const language = languageFromPath(sourcePathFromArtifact(artifact));
  const isCode = isCodeLanguage(language);
  const isPdf = artifact.hasOriginal && artifact.mimeType === "application/pdf";
  const { view, setView, passage } = useContentView(
    workspaceId,
    artifact.id,
    isPdf ? "pdf" : isCode ? "code" : "markdown",
  );

  return (
    <Card className="transition-colors duration-200">
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
        <div>
          <CardTitle className="flex items-center gap-2">
            <DocumentIcon className="size-5" aria-hidden />
            Content
          </CardTitle>
          <CardDescription>
            {editing
              ? "Editing replaces the content and re-processes the artifact in place."
              : "Stored payload for this artifact."}
          </CardDescription>
        </div>
        {!editing && (
          <ContentViewControls
            view={view}
            onViewChange={setView}
            isCode={isCode}
            isPdf={isPdf}
            downloadUrl={
              artifact.hasOriginal
                ? originalUrl(artifact.id, workspaceId, true)
                : null
            }
            copyValue={artifact.content ?? null}
          />
        )}
      </CardHeader>
      <CardContent className="space-y-6">
        {editing ? (
          <ContentEditor
            draft={draft}
            onDraftChange={onDraftChange}
            saving={saving}
            onSave={onSave}
            onCancel={onCancel}
            language={language}
            isMarkdown={!isCode}
          />
        ) : (
          <CitedContentBlock
            content={artifact.content}
            view={view}
            language={language}
            pdfUrl={isPdf ? originalUrl(artifact.id, workspaceId) : null}
            passage={passage}
          />
        )}
        <div className="md:hidden">
          <MetaLabel as="p" className="mb-1">
            Content hash
          </MetaLabel>
          <IdChip className="break-all">{artifact.contentHash}</IdChip>
        </div>
        {hasMetadata(artifact) && (
          <div className="md:hidden">
            <MetaLabel as="p" className="mb-1">
              Metadata
            </MetaLabel>
            <CodeBlock className="max-h-75 overflow-y-auto">
              <CodeBlockCode
                code={JSON.stringify(artifact.metadata, null, 2)}
                language="json"
              />
            </CodeBlock>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * Line-number gutter for shiki-highlighted code, via shiki's own documented
 * CSS-counter recipe over the `.line` spans it already emits — no
 * transformer plugin, and no change to the shared `CodeBlockCode` that
 * chat also renders through.
 */
const LINE_NUMBER_GUTTER_CLASS = cn(
  "[&_pre]:[counter-reset:line]",
  "[&_.line]:before:[counter-increment:line]",
  "[&_.line]:before:content-[counter(line)]",
  "[&_.line]:before:inline-block [&_.line]:before:w-8 [&_.line]:before:mr-4",
  "[&_.line]:before:text-right [&_.line]:before:select-none",
  "[&_.line]:before:text-muted-foreground/50",
);

type ContentBlockProps = {
  content: string | null | undefined;
  view: ContentView;
  language: string | null;
  pdfUrl: string | null;
};

function ContentBlock({ content, view, language, pdfUrl }: ContentBlockProps) {
  if (view === "pdf" && pdfUrl) {
    const loading = (
      <p className="text-sm text-muted-foreground">Loading PDF viewer…</p>
    );
    // pdfjs reads `window` as it loads, which would stop the server process.
    return (
      <ClientOnly fallback={loading}>
        <Suspense fallback={loading}>
          <ArtifactPdfView url={pdfUrl} />
        </Suspense>
      </ClientOnly>
    );
  }
  if (!content) {
    return <p className="text-sm text-muted-foreground italic">(empty)</p>;
  }
  if (view === "code") {
    return (
      <CodeBlock
        className={cn("max-h-125 overflow-y-auto", LINE_NUMBER_GUTTER_CLASS)}
      >
        <CodeBlockCode code={content} language={language ?? "text"} />
      </CodeBlock>
    );
  }
  if (view === "markdown") {
    return (
      <Markdown
        className={cn(
          "max-h-125 overflow-y-auto rounded-md border border-border/60 bg-muted/10 p-4",
          "typeset-docs",
        )}
      >
        {content}
      </Markdown>
    );
  }
  return (
    <CodeBlock
      className={cn("max-h-125 overflow-y-auto", LINE_NUMBER_GUTTER_CLASS)}
    >
      <CodeBlockCode code={content} language={language ?? "markdown"} />
    </CodeBlock>
  );
}

type CitedContentBlockProps = ContentBlockProps & {
  /** Undefined when the page was not opened from a citation. */
  passage: string | null | undefined;
};

const CitedContentBlock = ({ passage, ...block }: CitedContentBlockProps) =>
  passage === undefined || block.view === "pdf" ? (
    <ContentBlock {...block} />
  ) : (
    <CitedPassageView key={block.view} passage={passage}>
      <ContentBlock {...block} />
    </CitedPassageView>
  );
