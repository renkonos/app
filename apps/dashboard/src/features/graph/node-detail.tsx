import {
  Badge,
  Button,
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  MetaLabel,
  Separator,
} from "@renkonos/ui";
import { Link } from "@tanstack/react-router";
import { Activity, Crosshair, Rows3, X } from "lucide-react";
import { useState } from "react";
import { CopyIdRow } from "~/components/copy-id-row";
import { useAppState } from "~/providers/app-state";
import {
  type GraphLink,
  type GraphNode,
  linkEndpointId,
  linkEndpointNode,
} from "./types";

type NodeStatProps = {
  label: string;
  value: string | number;
};

type NodeDetailDrawerProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectedNode: GraphNode | null;
  links: GraphLink[];
  /**
   * The currently focused node id, if any. When this matches the
   * selected node, the Focus CTA renders disabled — already centered.
   */
  focusedNodeId: string | null;
  onNeighborClick: (node: GraphNode) => void;
  onFocus: (nodeId: string) => void;
};

const NodeStat = ({ label, value }: NodeStatProps) => (
  <div className="rounded-md border border-border/60 bg-secondary/75 p-3">
    <MetaLabel as="dt" className="mb-1 block">
      {label}
    </MetaLabel>
    <dd className="font-display text-xl font-semibold tabular-nums">{value}</dd>
  </div>
);

const neighborLinks = (node: GraphNode, links: GraphLink[]): GraphLink[] =>
  links.filter(
    (l) =>
      linkEndpointId(l.source) === node.id ||
      linkEndpointId(l.target) === node.id,
  );

/**
 * The endpoint opposite `nodeId`, once force-graph has hydrated it to
 * a node reference. Null for self-loops-in-flight (string endpoints
 * before the first engine pass) — callers skip those rows.
 */
function neighborNode(nodeId: string, link: GraphLink): GraphNode | null {
  const endpoint =
    linkEndpointId(link.source) === nodeId ? link.target : link.source;
  return linkEndpointNode(endpoint);
}

function graphLinkKey(link: GraphLink): string {
  const sourceId = linkEndpointId(link.source);
  const targetId = linkEndpointId(link.target);
  return `${sourceId}:${targetId}:${link.type}`;
}

type ConnectedNodesListProps = {
  node: GraphNode;
  links: GraphLink[];
  onNeighborClick: (node: GraphNode) => void;
};

const ConnectedNodesList = ({
  node,
  links,
  onNeighborClick,
}: ConnectedNodesListProps) => (
  <section className="space-y-3" aria-label="Connected nodes">
    <h4 className="flex items-center gap-2 text-sm font-medium">
      <Activity className="size-4 text-primary" aria-hidden />
      Connected Nodes
    </h4>
    <ul className="space-y-1.5">
      {neighborLinks(node, links).map((l) => {
        const neighbor = neighborNode(node.id, l);
        return !neighbor ? null : (
          <li key={graphLinkKey(l)}>
            <button
              type="button"
              onClick={() => onNeighborClick(neighbor)}
              aria-label={`Open node: ${neighbor.name}`}
              className="group flex w-full items-center justify-between gap-2 rounded-md border border-border/60 bg-secondary/75 px-3 py-2 text-left transition-colors hover:border-primary/40 hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <span
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: neighbor.color }}
                  aria-hidden
                />
                <span className="truncate text-xs font-medium transition-colors group-hover:text-primary">
                  {neighbor.name}
                </span>
              </span>
              <Badge
                variant="outline"
                className="shrink-0 border-border/60 font-mono text-[11px]"
              >
                {l.type || "RELATED"}
              </Badge>
            </button>
          </li>
        );
      })}
    </ul>
  </section>
);

type NodeDetailPanelProps = {
  readonly selectedNode: GraphNode | null;
  readonly links: GraphLink[];
  readonly focusedNodeId: string | null;
  readonly onNeighborClick: (node: GraphNode) => void;
  readonly onFocus: (nodeId: string) => void;
};

/** Docked node inspector for the workbench secondary rail. */
export function NodeDetailPanel({
  selectedNode,
  links,
  focusedNodeId,
  onNeighborClick,
  onFocus,
}: NodeDetailPanelProps) {
  const { workspaceId } = useAppState();

  if (!selectedNode) {
    return (
      <p className="p-4 text-xs text-muted-foreground">
        Select a node on the canvas to inspect its connections and focus its
        neighborhood.
      </p>
    );
  }

  return (
    <div className="flex flex-col">
      <header className="flex flex-col gap-1.5 border-b border-border/50 p-4">
        <Badge
          variant="outline"
          className="self-start border-primary/30 font-mono text-[11px] uppercase tracking-widest text-primary"
        >
          {selectedNode.type || "Entity"}
        </Badge>
        <h3 className="font-display text-xl font-semibold tracking-tight wrap-break-word">
          {selectedNode.name}
        </h3>
        <CopyIdRow id={selectedNode.id} noun="node ID" />
      </header>

      <div className="flex flex-col gap-5 p-4">
        <dl className="grid grid-cols-2 gap-3">
          <NodeStat
            label="Connections"
            value={neighborLinks(selectedNode, links).length}
          />
          <NodeStat label="Weight" value={(selectedNode.val || 1).toFixed(2)} />
        </dl>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-full"
          onClick={() => onFocus(selectedNode.id)}
          disabled={focusedNodeId === selectedNode.id}
        >
          <Crosshair className="size-3.5" aria-hidden />
          {focusedNodeId === selectedNode.id
            ? "Already focused"
            : "Focus on this node"}
        </Button>
        <Separator className="bg-border/50" />
        <ConnectedNodesList
          node={selectedNode}
          links={links}
          onNeighborClick={onNeighborClick}
        />
      </div>

      <footer className="border-t border-border/50 p-3">
        <Button
          nativeButton={false}
          variant="default"
          className="w-full"
          render={
            <Link
              to="/w/$workspaceId/entities"
              params={{ workspaceId }}
              search={{ entity: selectedNode.id }}
            />
          }
        >
          <Rows3 className="size-3.5" aria-hidden />
          Open entity record
        </Button>
      </footer>
    </div>
  );
}

/**
 * The last selected node. A close clears the selection at once, but the drawer
 * must keep its content while it slides out.
 */
function useLastNode(node: GraphNode | null): GraphNode | null {
  const [lastNode, setLastNode] = useState(node);
  if (node && node !== lastNode) setLastNode(node);
  return node ?? lastNode;
}

/** Phone counterpart of `NodeDetailPanel`: swipe down to dismiss. */
export function NodeDetailDrawer({
  open,
  onOpenChange,
  selectedNode: currentNode,
  links,
  focusedNodeId,
  onNeighborClick,
  onFocus,
}: NodeDetailDrawerProps) {
  const { workspaceId } = useAppState();
  const selectedNode = useLastNode(currentNode);
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent>
        {selectedNode && (
          <>
            <DrawerHeader className="relative gap-1.5 border-b border-border/50 pr-12 text-left!">
              <Badge
                variant="outline"
                className="self-start border-primary/30 font-mono text-[11px] uppercase tracking-widest text-primary"
              >
                {selectedNode.type || "Entity"}
              </Badge>
              <DrawerTitle className="font-display text-2xl font-semibold tracking-tight wrap-break-word">
                {selectedNode.name}
              </DrawerTitle>
              <DrawerDescription className="sr-only">
                Graph detail for {selectedNode.name}
              </DrawerDescription>
              <CopyIdRow id={selectedNode.id} noun="node ID" />
              <DrawerClose
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Close"
                    className="absolute top-2 right-3"
                  />
                }
              >
                <X aria-hidden />
              </DrawerClose>
            </DrawerHeader>

            <div className="min-h-0 space-y-6 overflow-y-auto px-4 py-3">
              <dl className="grid grid-cols-2 gap-3">
                <NodeStat
                  label="Connections"
                  value={neighborLinks(selectedNode, links).length}
                />
                <NodeStat
                  label="Weight"
                  value={(selectedNode.val || 1).toFixed(2)}
                />
              </dl>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full"
                onClick={() => onFocus(selectedNode.id)}
                disabled={focusedNodeId === selectedNode.id}
              >
                <Crosshair className="size-3.5" aria-hidden />
                {focusedNodeId === selectedNode.id
                  ? "Already focused"
                  : "Focus on this node"}
              </Button>
              <Separator className="bg-border/50" />
              <ConnectedNodesList
                node={selectedNode}
                links={links}
                onNeighborClick={onNeighborClick}
              />
            </div>
            <DrawerFooter className="border-t border-border/50">
              <Button
                nativeButton={false}
                variant="default"
                className="w-full"
                render={
                  <Link
                    to="/w/$workspaceId/entities"
                    params={{ workspaceId }}
                    search={{ entity: selectedNode.id }}
                  />
                }
              >
                <Rows3 className="size-3.5" aria-hidden />
                Open entity record
              </Button>
            </DrawerFooter>
          </>
        )}
      </DrawerContent>
    </Drawer>
  );
}
