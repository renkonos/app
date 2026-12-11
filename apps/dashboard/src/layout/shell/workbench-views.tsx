import type { Placement, ViewSpec } from "@renkonos/ui";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

export type ShellSection =
  | "overview"
  | "chat"
  | "sources"
  | "entities"
  | "graph"
  | "evals"
  | "podcast"
  | "settings";

export type ShellSectionConfig = {
  readonly primaryTitle: string;
  readonly secondaryTitle: string;
  readonly defaultPrimaryOpen: boolean;
  readonly defaultSecondaryOpen: boolean;
};

export const SECTION_SHELL_CONFIG: Readonly<
  Record<ShellSection, ShellSectionConfig>
> = {
  overview: {
    primaryTitle: "Explorer",
    secondaryTitle: "Workspace",
    defaultPrimaryOpen: false,
    defaultSecondaryOpen: true,
  },
  chat: {
    primaryTitle: "Chats",
    secondaryTitle: "Context",
    defaultPrimaryOpen: true,
    defaultSecondaryOpen: false,
  },
  sources: {
    primaryTitle: "Sources",
    secondaryTitle: "Inspector",
    defaultPrimaryOpen: true,
    defaultSecondaryOpen: true,
  },
  entities: {
    primaryTitle: "Explorer",
    secondaryTitle: "Inspector",
    defaultPrimaryOpen: false,
    defaultSecondaryOpen: false,
  },
  graph: {
    primaryTitle: "Graph",
    secondaryTitle: "Inspector",
    defaultPrimaryOpen: true,
    defaultSecondaryOpen: false,
  },
  evals: {
    primaryTitle: "Runs",
    secondaryTitle: "Inspector",
    defaultPrimaryOpen: false,
    defaultSecondaryOpen: false,
  },
  podcast: {
    primaryTitle: "Episodes",
    secondaryTitle: "Studio",
    defaultPrimaryOpen: false,
    defaultSecondaryOpen: false,
  },
  settings: {
    primaryTitle: "Settings",
    secondaryTitle: "Inspector",
    defaultPrimaryOpen: true,
    defaultSecondaryOpen: false,
  },
};

export function resolveShellSection(path: string): ShellSection {
  if (path === "/" || path === "") return "overview";
  if (path.startsWith("/chat")) return "chat";
  if (path.startsWith("/artifacts") || path === "/ingestion") return "sources";
  if (path.startsWith("/entities")) return "entities";
  if (path.startsWith("/graph")) return "graph";
  if (path.startsWith("/evals")) return "evals";
  if (path.startsWith("/podcast")) return "podcast";
  if (path.startsWith("/settings")) return "settings";
  return "overview";
}

export type ShellViewId =
  | "conversations"
  | "repos"
  | "sources"
  | "graphControls"
  | "graphLegend"
  | "settingsNav"
  | "overviewIndex"
  | "overviewGraph"
  | "overviewServices"
  | "chatContext"
  | "chatStudio"
  | "artifactMeta"
  | "artifactGraph"
  | "entityInspector"
  | "entityMerges"
  | "graphInspector";

export const DEFAULT_SHELL_PLACEMENT: Placement<ShellViewId> = {
  primary: [
    "conversations",
    "repos",
    "sources",
    "graphControls",
    "graphLegend",
    "settingsNav",
  ],
  secondary: [
    "overviewIndex",
    "overviewGraph",
    "overviewServices",
    "chatContext",
    "chatStudio",
    "artifactMeta",
    "artifactGraph",
    "entityInspector",
    "entityMerges",
    "graphInspector",
  ],
};

export type ShellViewsRecord = Readonly<Record<ShellViewId, ViewSpec>>;

const EMPTY_VIEWS: ShellViewsRecord = {
  conversations: null,
  repos: null,
  sources: null,
  graphControls: null,
  graphLegend: null,
  settingsNav: null,
  overviewIndex: null,
  overviewGraph: null,
  overviewServices: null,
  chatContext: null,
  chatStudio: null,
  artifactMeta: null,
  artifactGraph: null,
  entityInspector: null,
  entityMerges: null,
  graphInspector: null,
};

export type ShellPanelHandlers = {
  readonly openPrimary: () => void;
  readonly openSecondary: () => void;
};

const NOOP_HANDLERS: ShellPanelHandlers = {
  openPrimary: () => {},
  openSecondary: () => {},
};

type ShellViewsActions = {
  readonly setView: (id: ShellViewId, spec: ViewSpec) => void;
  readonly bindPanels: (handlers: ShellPanelHandlers) => void;
  readonly openPrimary: () => void;
  readonly openSecondary: () => void;
};

const ShellViewsStateContext = createContext<ShellViewsRecord>(EMPTY_VIEWS);
const ShellViewsActionsContext = createContext<ShellViewsActions | null>(null);

type ShellViewsProviderProps = {
  readonly children: ReactNode;
};

export function ShellViewsProvider({ children }: ShellViewsProviderProps) {
  const [views, setViews] = useState<ShellViewsRecord>(EMPTY_VIEWS);
  const handlersRef = useRef<ShellPanelHandlers>(NOOP_HANDLERS);

  const setView = useCallback((id: ShellViewId, spec: ViewSpec) => {
    setViews((current) =>
      current[id] === spec ? current : { ...current, [id]: spec },
    );
  }, []);

  const bindPanels = useCallback((handlers: ShellPanelHandlers) => {
    handlersRef.current = handlers;
  }, []);

  const openPrimary = useCallback(() => {
    handlersRef.current.openPrimary();
  }, []);

  const openSecondary = useCallback(() => {
    handlersRef.current.openSecondary();
  }, []);

  const actions = useMemo<ShellViewsActions>(
    () => ({ setView, bindPanels, openPrimary, openSecondary }),
    [setView, bindPanels, openPrimary, openSecondary],
  );

  return (
    <ShellViewsActionsContext.Provider value={actions}>
      <ShellViewsStateContext.Provider value={views}>
        {children}
      </ShellViewsStateContext.Provider>
    </ShellViewsActionsContext.Provider>
  );
}

export const useShellViews = (): ShellViewsRecord =>
  useContext(ShellViewsStateContext);

export function useBindShellPanels(handlers: ShellPanelHandlers): void {
  const actions = useContext(ShellViewsActionsContext);
  const bindPanels = actions?.bindPanels;
  useEffect(() => {
    if (!bindPanels) return;
    bindPanels(handlers);
  }, [bindPanels, handlers]);
}

export function useShellPanels(): ShellPanelHandlers {
  const actions = useContext(ShellViewsActionsContext);
  return useMemo(
    () =>
      actions
        ? {
            openPrimary: actions.openPrimary,
            openSecondary: actions.openSecondary,
          }
        : NOOP_HANDLERS,
    [actions],
  );
}

/**
 * Registers a route-owned view into the app shell's customizable side panels.
 * Automatically clears the view on unmount so non-contributing routes stay clean.
 */
export function useShellView(id: ShellViewId, spec: ViewSpec): void {
  const actions = useContext(ShellViewsActionsContext);
  const setView = actions?.setView;

  useIsomorphicLayoutEffect(() => {
    if (!setView) return;
    setView(id, spec);
  }, [setView, id, spec]);

  useIsomorphicLayoutEffect(() => {
    if (!setView) return;
    return () => setView(id, null);
  }, [setView, id]);
}
