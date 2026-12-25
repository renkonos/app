import {
  Badge,
  Card,
  CardContent,
  cn,
  DocumentIcon,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@renkonos/ui";
import { Link } from "@tanstack/react-router";
import { ChevronRight, Folder } from "lucide-react";
import { useState } from "react";
import { displayArtifactTypeFor } from "~/lib/code-language";
import { compareNames } from "~/lib/compare-names";
import { useAppState } from "~/providers/app-state";
import type { ArtifactTreeItem } from "~/server/services";
import { segmentsFor } from "./artifact-tree-path";
import { ArtifactsPanelHeader } from "./artifacts-panel-header";

const folderEase =
  "duration-200 ease-[cubic-bezier(0.33,0,0.2,1)] motion-reduce:transition-none";

/** Skip enter animation when expanding a fat folder — height/opacity on
 * hundreds of rows janks harder than a hard cut. */
const HEAVY_FOLDER = 64;

type FileNode = {
  kind: "file";
  name: string;
  id: string;
  type: string;
};

type FolderNode = {
  kind: "folder";
  name: string;
  children: TreeNode[];
  fileCount: number;
};

type TreeNode = FileNode | FolderNode;

/** Substring match over an artifact's full path + title (case-insensitive). */
function matchesQuery(item: ArtifactTreeItem, needle: string): boolean {
  if (!needle) return true;
  const hay = `${segmentsFor(item).join("/")} ${item.title}`.toLowerCase();
  return hay.includes(needle);
}

function findFolder(children: TreeNode[], name: string): FolderNode {
  for (const child of children) {
    if (child.kind === "folder" && child.name === name) return child;
  }
  const folder: FolderNode = {
    kind: "folder",
    name,
    children: [],
    fileCount: 0,
  };
  children.push(folder);
  return folder;
}

/** Nest flat artifact rows into a folder hierarchy from their paths. */
function buildTree(items: ArtifactTreeItem[]): TreeNode[] {
  const root: TreeNode[] = [];
  for (const item of items) {
    const segments = segmentsFor(item);
    const leafName = segments.at(-1) ?? item.title;
    let cursor = root;
    for (const segment of segments.slice(0, -1)) {
      cursor = findFolder(cursor, segment).children;
    }
    cursor.push({
      kind: "file",
      name: leafName,
      id: item.id,
      type: displayArtifactTypeFor({
        type: item.type,
        title: item.title,
        path: item.path,
      }),
    });
  }
  return sortTree(root);
}

/** Folders before files, each alphabetical — depth-first. Fills fileCount. */
function sortTree(nodes: TreeNode[]): TreeNode[] {
  const sorted = [...nodes].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "folder" ? -1 : 1;
    return compareNames(a.name, b.name);
  });
  return sorted.map((node) => {
    if (node.kind === "file") return node;
    const children = sortTree(node.children);
    const fileCount = children.reduce(
      (sum, child) => sum + (child.kind === "file" ? 1 : child.fileCount),
      0,
    );
    return { kind: "folder", name: node.name, children, fileCount };
  });
}

type FileRowProps = { node: FileNode; depth: number };

const rowContain =
  "[content-visibility:auto] [contain-intrinsic-size:auto_2.25rem]";

const FileRow = ({ node, depth }: FileRowProps) => {
  const { workspaceId } = useAppState();
  return (
    <Link
      from="/w/$workspaceId/artifacts"
      to="/w/$workspaceId/artifacts/$artifactId"
      params={{ workspaceId, artifactId: node.id }}
      search={(prev) => prev}
      className={cn(
        rowContain,
        "group flex items-center gap-2 rounded-md py-1.5 pr-2 text-sm transition-colors hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
      )}
      style={{ paddingLeft: `${depth * 16 + 8}px` }}
    >
      <DocumentIcon
        className="size-4 shrink-0 text-primary/50 transition-colors group-hover:text-primary"
        aria-hidden
      />
      <span className="truncate font-mono transition-colors group-hover:text-primary">
        {node.name}
      </span>
      <Badge
        variant="outline"
        className="ml-auto h-4 rounded-sm border-border/50 px-1 font-mono text-[10px] uppercase tracking-widest"
      >
        {node.type}
      </Badge>
    </Link>
  );
};

type FolderRowProps = { node: FolderNode; depth: number };

function FolderRow({ node, depth }: FolderRowProps) {
  // Only root folders start open — nested stay collapsed so a fat repo
  // doesn't mount thousands of rows on first paint.
  const [open, setOpen] = useState(depth === 0);
  const heavy = node.fileCount > HEAVY_FOLDER;
  return (
    <div className={rowContain}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full cursor-pointer items-center gap-2 rounded-md py-1.5 pr-2 text-left text-sm transition-colors hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        style={{ paddingLeft: `${depth * 16 + 8}px` }}
      >
        <ChevronRight
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-transform",
            folderEase,
            open && "rotate-90",
          )}
          aria-hidden
        />
        <Folder className="size-4 shrink-0 text-primary/60" aria-hidden />
        <span className="truncate font-mono font-medium">{node.name}</span>
        <span className="ml-auto font-mono text-[11px] text-muted-foreground">
          {node.fileCount}
        </span>
      </button>
      {open ? (
        <div
          className={cn(
            !heavy &&
              "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-top-1 motion-safe:duration-200",
          )}
        >
          <TreeNodes nodes={node.children} depth={depth + 1} />
        </div>
      ) : null}
    </div>
  );
}

type TreeNodesProps = { nodes: TreeNode[]; depth: number };

function TreeNodes({ nodes, depth }: TreeNodesProps) {
  return (
    <div className={cn(depth === 0 && "divide-y divide-border/30")}>
      {nodes.map((node) =>
        node.kind === "folder" ? (
          <FolderRow key={`d:${node.name}`} node={node} depth={depth} />
        ) : (
          <FileRow key={node.id} node={node} depth={depth} />
        ),
      )}
    </div>
  );
}

type ArtifactTreeProps = {
  items: ArtifactTreeItem[];
  query: string;
  onQueryChange: (value: string) => void;
};

/** Folder-tree view of artifacts, nested by `repo/path` metadata. */
export function ArtifactTree({
  items,
  query,
  onQueryChange,
}: ArtifactTreeProps) {
  const needle = query.trim().toLowerCase();
  const filtered = needle
    ? items.filter((item) => matchesQuery(item, needle))
    : items;
  const tree = buildTree(filtered);

  const summary =
    items.length === 0
      ? "No artifacts found"
      : needle
        ? `${filtered.length} of ${items.length} artifacts match`
        : `${items.length} artifacts`;

  return (
    <Card className="border-border/50 overflow-hidden py-0 gap-0">
      <ArtifactsPanelHeader
        title="Object Tree"
        summary={summary}
        query={query}
        onQueryChange={onQueryChange}
        searchPlaceholder="Filter by path or name…"
        searchId="artifact-tree-search"
      />
      <CardContent className="p-2">
        {tree.length === 0 ? (
          <Empty className="border-none py-20">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Folder aria-hidden />
              </EmptyMedia>
              <EmptyTitle>
                {items.length === 0 ? "Tree empty" : "No matches"}
              </EmptyTitle>
              <EmptyDescription>
                {items.length === 0
                  ? "Clone a repository or ingest content to populate the tree."
                  : "No artifacts match this filter. Try a different path or name."}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <TreeNodes nodes={tree} depth={0} />
        )}
      </CardContent>
    </Card>
  );
}
