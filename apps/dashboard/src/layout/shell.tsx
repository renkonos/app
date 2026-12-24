import {
  SidebarProvider,
  useSidebar,
  useStoredFlag,
  Views,
} from "@renkonos/ui";
import { useRouterState } from "@tanstack/react-router";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { RouteProgressBar } from "~/components/route-progress-bar";
import { AppActivityBar } from "~/layout/shell/app-activity-bar";
import { AppHeader } from "~/layout/shell/app-header";
import { StatusBar } from "~/layout/shell/status-bar";
import {
  DEFAULT_SHELL_PLACEMENT,
  resolveShellSection,
  SECTION_SHELL_CONFIG,
  type ShellSection,
  ShellViewsProvider,
  useBindShellPanels,
  useShellViews,
} from "~/layout/shell/workbench-views";
import { useAppState } from "~/providers/app-state";

type ShellProps = {
  children: React.ReactNode;
  fullBleed?: boolean;
};

type ShellScreenProps = ShellProps & {
  readonly path: string;
  readonly pathname: string;
};

type ShellSectionFrameProps = ShellScreenProps & {
  readonly section: ShellSection;
  readonly railExpanded: boolean;
  readonly setRailExpanded: (next: boolean) => void;
};

function useWorkbenchShortcuts(
  togglePrimary: () => void,
  toggleSecondary: () => void,
) {
  // ⌘B toggles primary side bar; ⌘⇧B toggles secondary side bar.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return;
      if (event.key.toLowerCase() !== "b") return;
      event.preventDefault();
      if (event.shiftKey) toggleSecondary();
      else togglePrimary();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [togglePrimary, toggleSecondary]);
}

function useSectionPanelFlags(section: ShellSection) {
  const config = SECTION_SHELL_CONFIG[section];
  const [primaryOpen, setPrimaryOpen] = useStoredFlag(
    `renkonos-${section}-primary-open`,
    config.defaultPrimaryOpen,
  );
  const [primaryPinned, setPrimaryPinned] = useStoredFlag(
    `renkonos-${section}-primary-pinned`,
    true,
  );
  const [secondaryOpen, setSecondaryOpen] = useStoredFlag(
    `renkonos-${section}-secondary-open`,
    config.defaultSecondaryOpen,
  );
  const [secondaryPinned, setSecondaryPinned] = useStoredFlag(
    `renkonos-${section}-secondary-pinned`,
    true,
  );

  useWorkbenchShortcuts(
    () => setPrimaryOpen(!primaryOpen),
    () => setSecondaryOpen(!secondaryOpen),
  );

  const panelHandlers = useMemo(
    () => ({
      openPrimary: () => setPrimaryOpen(true),
      openSecondary: () => setSecondaryOpen(true),
    }),
    [setPrimaryOpen, setSecondaryOpen],
  );
  useBindShellPanels(panelHandlers);

  return {
    config,
    primaryOpen,
    setPrimaryOpen,
    primaryPinned,
    setPrimaryPinned,
    secondaryOpen,
    setSecondaryOpen,
    secondaryPinned,
    setSecondaryPinned,
    primaryToggle: {
      open: primaryOpen,
      toggle: () => setPrimaryOpen(!primaryOpen),
    },
    secondaryToggle: {
      open: secondaryOpen,
      toggle: () => setSecondaryOpen(!secondaryOpen),
    },
    resetOpen: () => {
      setPrimaryOpen(config.defaultPrimaryOpen);
      setSecondaryOpen(config.defaultSecondaryOpen);
    },
  } as const;
}

type ShellScrollContextValue = {
  readonly scrollContainer: HTMLDivElement | null;
  readonly compactHeaderSlot: HTMLDivElement | null;
};

const ShellScrollContext = createContext<ShellScrollContextValue>({
  scrollContainer: null,
  compactHeaderSlot: null,
});

export const useShellScroll = () => useContext(ShellScrollContext);

function ShellScreen({
  children,
  fullBleed,
  path,
  pathname,
}: ShellScreenProps) {
  const [scrollContainer, setScrollContainer] = useState<HTMLDivElement | null>(
    null,
  );
  const [compactHeaderSlot, setCompactHeaderSlot] =
    useState<HTMLDivElement | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: pathname is the trigger
  useEffect(() => {
    const id = requestAnimationFrame(() =>
      scrollContainer?.scrollTo({ top: 0 }),
    );
    return () => cancelAnimationFrame(id);
  }, [pathname, scrollContainer]);

  const scrollContext = useMemo(
    () => ({ scrollContainer, compactHeaderSlot }),
    [scrollContainer, compactHeaderSlot],
  );

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <div
        aria-hidden
        className="slate-grain pointer-events-none absolute inset-0 z-0 opacity-[0.28]"
      />
      <ShellScrollContext.Provider value={scrollContext}>
        <div className="relative z-1 flex min-h-0 flex-1 flex-col">
          <AppHeader path={path} />

          {fullBleed ? (
            <div className="min-h-0 flex-1 overflow-hidden">{children}</div>
          ) : (
            <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
              <div
                ref={setCompactHeaderSlot}
                className="pointer-events-none absolute inset-x-0 top-0 z-20"
              />
              <div
                ref={setScrollContainer}
                className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden"
              >
                <div className="mx-auto w-full max-w-7xl px-3 py-4 md:p-6 lg:p-10">
                  {children}
                </div>
              </div>
            </div>
          )}
        </div>
      </ShellScrollContext.Provider>
    </div>
  );
}

function ShellSectionFrame({
  children,
  fullBleed,
  path,
  pathname,
  section,
  railExpanded,
  setRailExpanded,
}: ShellSectionFrameProps) {
  const { isMobile } = useSidebar();
  const views = useShellViews();
  const flags = useSectionPanelFlags(section);

  return (
    <Views
      layoutId={`renkonos-workbench-${section}`}
      storageKey={`renkonos-workbench-views-${section}`}
      views={views}
      defaultPlacement={DEFAULT_SHELL_PLACEMENT}
      activity={
        <AppActivityBar
          path={path}
          expanded={railExpanded}
          onExpandedChange={setRailExpanded}
        />
      }
      primary={{
        title: flags.config.primaryTitle,
        open: isMobile ? false : flags.primaryOpen,
        setOpen: flags.setPrimaryOpen,
        pinned: flags.primaryPinned,
        setPinned: flags.setPrimaryPinned,
        rail: !isMobile,
      }}
      secondary={
        isMobile
          ? undefined
          : {
              title: flags.config.secondaryTitle,
              open: flags.secondaryOpen,
              setOpen: flags.setSecondaryOpen,
              pinned: flags.secondaryPinned,
              setPinned: flags.setSecondaryPinned,
              rail: true,
            }
      }
      status={(layout) => (
        <StatusBar
          layout={layout}
          primary={flags.primaryToggle}
          secondary={flags.secondaryToggle}
          onReset={() => {
            layout.reset();
            flags.resetOpen();
          }}
        />
      )}
    >
      <RouteProgressBar />
      <ShellScreen fullBleed={fullBleed} path={path} pathname={pathname}>
        {children}
      </ShellScreen>
    </Views>
  );
}

function ShellFrame({ children, fullBleed }: ShellProps) {
  const { location } = useRouterState();
  const path = location.pathname.replace(/^\/w\/[^/]+/, "") || "/";
  const section = resolveShellSection(path);
  const [railExpanded, setRailExpanded] = useStoredFlag(
    "renkonos-rail-expanded",
    false,
  );

  return (
    <ShellSectionFrame
      section={section}
      path={path}
      pathname={location.pathname}
      fullBleed={fullBleed}
      railExpanded={railExpanded}
      setRailExpanded={setRailExpanded}
    >
      {children}
    </ShellSectionFrame>
  );
}

export function Shell({ children, fullBleed }: ShellProps) {
  const { sidebarOpen, setSidebarOpen } = useAppState();

  return (
    <SidebarProvider
      open={sidebarOpen}
      onOpenChange={setSidebarOpen}
      className="h-svh overflow-hidden"
    >
      <ShellViewsProvider>
        <ShellFrame fullBleed={fullBleed}>{children}</ShellFrame>
      </ShellViewsProvider>
    </SidebarProvider>
  );
}
