import tw from "@styled-cva/react";
import {
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useRef,
} from "react";
import { useDefaultLayout, usePanelRef } from "react-resizable-panels";
import { useDelay } from "../hooks/gesture.internal";
import {
  ease,
  fitSideBar,
  onceOpen,
  pageLayout,
  pullOf,
  SIDE_BAR,
  SNAP,
  SNAP_MS,
  settlePanel,
} from "../hooks/side-panel.internal";
import { safeStorage } from "../hooks/use-persisted";
import { usePressDrag } from "../hooks/use-press-drag";
import { sideName } from "../hooks/view-drag.internal";
import { cn } from "../lib/utils";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "./ui/resizable";
import { Sheet, SheetContent } from "./ui/sheet";

export type SideBarFlag = {
  readonly open: boolean;
  readonly setOpen: (open: boolean) => void;
};

export type WorkbenchSide = "primary" | "secondary";

function useSideBarPanel({ open, setOpen }: SideBarFlag) {
  const ref = usePanelRef();

  useEffect(() => settlePanel(ref, open), [open, ref]);

  const onResize = (_size: unknown, _id: unknown, previous?: unknown) => {
    if (previous === undefined) return;
    const collapsed = ref.current?.isCollapsed() ?? false;
    if (collapsed === open) setOpen(!collapsed);
  };

  return { panelRef: ref, onResize } as const;
}

const Frame = tw.div`flex h-svh w-full flex-col overflow-hidden bg-sidebar`;
const Row = tw.div`flex min-h-0 flex-1 pr-1.5 pt-1.5 pb-1.5 max-md:p-0`;
const Body = tw.div`flex min-w-0 flex-1`;
const Stage = tw(Body)`relative`;
const Slot = tw.div`size-full`;
const Screen = tw(ResizablePanel)`
  flex flex-col overflow-hidden rounded-lg border border-sidebar-border/80
  bg-background max-md:rounded-none max-md:border-0
`;

const RAIL_SIZE = "2rem";

const Holder = tw.div`
  relative size-full overflow-hidden rounded-lg border border-sidebar-border/80
`;
const RailStrip = tw.div`
  absolute inset-0 flex flex-col items-center overflow-y-auto bg-sidebar py-2
`;

const PULL_FADE = { opacity: "calc(1 - var(--pull, 0) * 0.5)" };
const DEFAULT_SIZE = { primary: "18rem", secondary: "20rem" } as const;
const DOUBLE_MS = 250;

function useSnapEase(side: WorkbenchSide, docked: boolean) {
  const node = useRef<HTMLDivElement | null>(null);
  const seen = useRef(docked);
  useEffect(() => {
    if (seen.current === docked) return;
    seen.current = docked;
    ease(node.current);
  }, [docked]);

  const drag = usePressDrag({
    start: () => ({
      panel: node.current,
      min: pageLayout.rem(SIDE_BAR.minSize),
      band: pageLayout.rem(SIDE_BAR.collapsedThreshold),
    }),
    move: ({ event }, { panel, min, band }) => {
      if (!panel) return;
      const { held, pulled } = pullOf(
        panel.getBoundingClientRect(),
        event.clientX,
        side,
        min,
        band,
      );
      panel.style.transition = held ? SNAP : "";
      panel.style.setProperty("--pull", String(pulled));
    },
    end: (_dragged, { panel }) => {
      panel?.style.removeProperty("--pull");
      setTimeout(() => {
        if (panel) panel.style.transition = "";
      }, SNAP_MS);
    },
  });

  return { elementRef: node, drag } as const;
}

const MARK = `
  before:pointer-events-none before:absolute before:top-(--edge-y,50%) before:h-10 before:w-[3px]
  before:-translate-y-1/2 before:bg-maple-seal before:opacity-0
  before:transition-[top,opacity] before:duration-100 before:ease-out motion-reduce:before:transition-none
`;

const Edge = tw(ResizableHandle)`
  z-20 w-1.5 bg-transparent cursor-col-resize after:w-4 before:left-1/2 before:-translate-x-1/2 max-md:hidden
  data-[separator=active]:before:opacity-100
  data-[separator=hover]:before:opacity-100
`;

const followPointer = (event: PointerEvent<HTMLElement>) => {
  const { currentTarget, clientY } = event;
  currentTarget.style.setProperty(
    "--edge-y",
    `${clientY - currentTarget.getBoundingClientRect().top}px`,
  );
};

type SideEdgeProps = SideBarFlag & {
  readonly side: WorkbenchSide;
  readonly railed: boolean;
  readonly floating: boolean;
  readonly drag: ReturnType<typeof usePressDrag>;
  readonly onFit: () => void;
};

function SideEdge({
  side,
  open,
  setOpen,
  railed,
  floating,
  drag,
  onFit,
}: SideEdgeProps) {
  const closing = useDelay();
  const onClick = (event: MouseEvent) => {
    if (event.detail > 1) {
      closing.clear();
      return;
    }
    if (open) closing.set(() => setOpen(false), DOUBLE_MS);
    else setOpen(true);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || (side !== "secondary" && !floating)) return;
    event.preventDefault();
    setOpen(!open);
  };
  const shut = side === "primary" ? "cursor-e-resize" : "cursor-w-resize";
  const name = sideName(side);

  return (
    <Edge
      disableDoubleClick
      aria-label={open ? `Close the ${name}` : `Open the ${name}`}
      className={cn(MARK, !open && [railed ? "" : "bg-transparent", shut])}
      onPointerDown={drag.onPointerDown}
      onClickCapture={drag.onClickCapture}
      onPointerEnter={followPointer}
      onPointerMove={followPointer}
      onClick={onClick}
      onDoubleClick={() => open && onFit()}
      onKeyDownCapture={onKeyDown}
    />
  );
}

export type SidePanelProps = SideBarFlag & {
  readonly side: WorkbenchSide;
  readonly rail?: ReactNode;
  readonly floating?: boolean;
  readonly onDock?: () => void;
  readonly label?: string;
  readonly resets?: number;
  readonly children: ReactNode;
};

function useWidthReset(
  panel: ReturnType<typeof usePanelRef>,
  side: WorkbenchSide,
  docked: boolean,
  resets?: number,
) {
  const seen = useRef(resets);
  useEffect(() => {
    if (seen.current === resets || !docked) return;
    return onceOpen(panel, () => {
      seen.current = resets;
      panel.current?.resize(DEFAULT_SIZE[side]);
    });
  }, [resets, docked, panel, side]);
}

type FloatingProps = Pick<SidePanelProps, "side" | "label" | "children"> &
  SideBarFlag;

const Floating = ({ side, label, open, setOpen, children }: FloatingProps) => (
  <Sheet open={open} onOpenChange={setOpen}>
    <SheetContent
      side={side === "primary" ? "left" : "right"}
      showCloseButton={false}
      aria-label={label}
      className="gap-0 p-0"
    >
      {children}
    </SheetContent>
  </Sheet>
);

export function SidePanel({
  side,
  open,
  setOpen,
  rail,
  floating,
  onDock,
  label,
  resets,
  children,
}: SidePanelProps) {
  const docked = open && !floating;
  const panel = useSideBarPanel({
    open: docked,
    setOpen: (next) => {
      if (next) onDock?.();
      setOpen(next);
    },
  });
  useWidthReset(panel.panelRef, side, docked, resets);
  const snap = useSnapEase(side, docked);
  const slot = useRef<HTMLDivElement | null>(null);
  const shut = () => setOpen(false);
  const fit = () =>
    fitSideBar({
      slot: slot.current,
      node: snap.elementRef.current,
      panel: panel.panelRef,
      shut,
    });
  const edge = (
    <SideEdge
      side={side}
      open={open}
      setOpen={setOpen}
      railed={!!rail}
      floating={!!floating}
      drag={snap.drag}
      onFit={fit}
    />
  );

  return (
    <>
      {side === "secondary" && edge}
      <ResizablePanel
        id={side}
        defaultSize={DEFAULT_SIZE[side]}
        {...SIDE_BAR}
        collapsedSize={rail ? RAIL_SIZE : SIDE_BAR.collapsedSize}
        elementRef={snap.elementRef}
        {...panel}
      >
        <Holder>
          <Slot ref={slot} inert={!docked} style={PULL_FADE}>
            {!floating && children}
          </Slot>
          {rail && !docked && (
            <RailStrip
              className={cn(
                MARK,
                "hover:before:opacity-100",
                side === "primary"
                  ? "cursor-e-resize before:right-0"
                  : "cursor-w-resize before:left-0",
              )}
              onPointerEnter={followPointer}
              onPointerMove={followPointer}
              onClick={() => setOpen(true)}
            >
              {rail}
            </RailStrip>
          )}
        </Holder>
      </ResizablePanel>
      {side === "primary" && edge}
      {floating && (
        <Floating side={side} label={label} open={open} setOpen={setOpen}>
          {children}
        </Floating>
      )}
    </>
  );
}

const panelId = (side: WorkbenchSide, present: boolean) =>
  present ? side : `${side}-absent`;

const useWorkbenchLayout = (
  id: string,
  hasPrimary: boolean,
  hasSecondary: boolean,
) =>
  useDefaultLayout({
    id,
    panelIds: [
      panelId("primary", hasPrimary),
      "main",
      panelId("secondary", hasSecondary),
    ],
    storage: safeStorage("local"),
  });

type AbsentProps = { readonly side: WorkbenchSide };
const Absent = ({ side }: AbsentProps) => (
  <ResizablePanel
    id={panelId(side, false)}
    defaultSize={0}
    minSize={0}
    maxSize={0}
  />
);

export type WorkbenchProps = {
  readonly layoutId: string;
  readonly activity: ReactNode;
  readonly primary?: ReactNode;
  readonly secondary?: ReactNode;
  readonly top?: ReactNode;
  readonly overlay?: ReactNode;
  readonly beside?: ReactNode;
  readonly status?: ReactNode;
  readonly className?: string;
  readonly children: ReactNode;
};

export function Workbench({
  layoutId,
  activity,
  primary,
  secondary,
  top,
  overlay,
  beside,
  status,
  className,
  children,
}: WorkbenchProps) {
  const layout = useWorkbenchLayout(layoutId, !!primary, !!secondary);

  return (
    <Frame className={className}>
      {top}
      <Row>
        {activity}
        <Body>
          <Stage>
            <ResizablePanelGroup
              id={layoutId}
              defaultLayout={layout.defaultLayout}
              onLayoutChanged={layout.onLayoutChanged}
              className="min-w-0 flex-1"
            >
              {primary || <Absent side="primary" />}
              <Screen id="main" minSize="20rem" data-slot="workbench">
                {children}
              </Screen>
              {secondary || <Absent side="secondary" />}
            </ResizablePanelGroup>
            {overlay}
          </Stage>
          {beside}
        </Body>
      </Row>
      {status}
    </Frame>
  );
}
