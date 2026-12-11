import {
  Breadcrumb,
  BreadcrumbEllipsis,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@renkonos/ui";
import { Link } from "@tanstack/react-router";
import { Fragment, type ReactNode } from "react";

type ArtifactSourceBreadcrumbsProps = {
  workspaceId: string;
  /** Full path segments including the filename as the last entry. */
  segments: string[];
};

type DirCrumb =
  | { kind: "link"; label: string; q: string }
  | { kind: "ellipsis" };

/** Keep first + last two dirs; collapse the middle on deep paths. */
function dirCrumbs(segments: string[]): DirCrumb[] {
  const dirs = segments.slice(0, -1);
  const linkAt = (index: number): DirCrumb => ({
    kind: "link",
    label: dirs[index] ?? "",
    q: segments.slice(0, index + 1).join("/"),
  });
  return dirs.length <= 3
    ? dirs.map((_, index) => linkAt(index))
    : [
        linkAt(0),
        { kind: "ellipsis" },
        linkAt(dirs.length - 2),
        linkAt(dirs.length - 1),
      ];
}

const treeSearch = (q: string) => ({
  q,
  repo: "",
  view: "tree" as const,
  page: 1,
  limit: 25,
});

type TreeCrumbLinkProps = {
  workspaceId: string;
  q: string;
  children: ReactNode;
};

const TreeCrumbLink = ({ workspaceId, q, children }: TreeCrumbLinkProps) => (
  <BreadcrumbLink
    render={
      <Link
        to="/w/$workspaceId/artifacts"
        params={{ workspaceId }}
        search={treeSearch(q)}
      />
    }
  >
    {children}
  </BreadcrumbLink>
);

/** Path crumbs for a source file; folder links open the object tree filtered. */
export function ArtifactSourceBreadcrumbs({
  workspaceId,
  segments,
}: ArtifactSourceBreadcrumbsProps) {
  const file = segments.at(-1);
  if (!file) return null;
  const dirs = dirCrumbs(segments);

  return (
    <Breadcrumb>
      <BreadcrumbList className="font-mono text-xs sm:gap-1.5">
        <BreadcrumbItem>
          <TreeCrumbLink workspaceId={workspaceId} q="">
            Sources
          </TreeCrumbLink>
        </BreadcrumbItem>
        {dirs.map((crumb, index) => (
          <Fragment key={crumb.kind === "link" ? crumb.q : `e:${index}`}>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              {crumb.kind === "ellipsis" ? (
                <BreadcrumbEllipsis />
              ) : (
                <TreeCrumbLink workspaceId={workspaceId} q={crumb.q}>
                  {crumb.label}
                </TreeCrumbLink>
              )}
            </BreadcrumbItem>
          </Fragment>
        ))}
        <BreadcrumbSeparator />
        <BreadcrumbItem>
          <BreadcrumbPage className="font-mono">{file}</BreadcrumbPage>
        </BreadcrumbItem>
      </BreadcrumbList>
    </Breadcrumb>
  );
}
