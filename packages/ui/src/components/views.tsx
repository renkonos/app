import {
  DndContext,
  DragOverlay,
  useDraggable,
  useDroppable,
} from "@dnd-kit/core";
import tw from "@styled-cva/react";
import {
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  GripVertical,
  Pin,
} from "lucide-react";
import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import { useDefaultLayout, usePanelRef } from "react-resizable-panels";
import { otherSide, shownOn, sideOf } from "../hooks/placement.internal";
import { forgetLayouts } from "../hooks/side-panel.internal";
import { safeStorage } from "../hooks/use-persisted";
import {
  type Placement,
  usePlacement,
  type ViewSide,
} from "../hooks/use-placement";
import {
  sideName,
  useViewDrag,
  type ViewHover,
} from "../hooks/view-drag.internal";
import { IconAction } from "./icon-action";
import { Button } from "./ui/button";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "./ui/resizable";
import {
  Sidebar,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
} from "./ui/sidebar";
import {
  type SideBarFlag,
  SidePanel,
  Workbench,
  type WorkbenchProps,
} from "./workbench";

export type ViewSpec = {
  readonly title: string;
  readonly body: ReactNode;
  readonly icon?: ReactNode;
  readonly actions?: ReactNode;
  readonly defaultSize?: string;
} | null;

const VIEW_HEAD = "2rem";

const ViewLabel = tw.span`truncate text-xs font-medium text-muted-foreground`;

const ViewHead = tw.div(
  [
    "group/head relative flex shrink-0 items-center gap-1",
    "data-dragging:opacity-50",
  ],
  {
    variants: {
      $lone: {
        true: "h-12 pr-2 pl-2",
        false: "h-8 border-b border-sidebar-border pr-1",
      },
    },
    defaultVariants: { $lone: false },
  },
);

const REVEAL =
  "opacity-0 group-focus-within/head:opacity-100 group-hover/head:opacity-100 pointer-coarse:opacity-100 [@media(hover:none)]:opacity-100";

const REVEAL_ON_TOUCH = `pointer-events-none opacity-0
  group-hover/head:pointer-events-auto group-hover/head:opacity-100
  group-focus-within/head:pointer-events-auto group-focus-within/head:opacity-100
  group-data-touched/head:pointer-events-auto group-data-touched/head:opacity-100`;

const GRIP = "cursor-grab touch-none active:cursor-grabbing";

const ViewActions = tw.div("flex items-center", {
  variants: {
    $float: {
      true: [
        "absolute inset-y-0 right-0 z-10 bg-linear-to-l from-muted from-75%",
        "to-transparent pr-0.75 pl-4",
        REVEAL_ON_TOUCH,
      ],
      false: REVEAL,
    },
  },
  defaultVariants: { $float: false },
});

const DropMark = tw.div(
  "pointer-events-none absolute inset-x-0 z-10 h-0.5 bg-maple-seal",
  {
    variants: { $edge: { before: "top-0", after: "bottom-0" } },
    defaultVariants: { $edge: "before" },
  },
);

const GhostHead = tw.div`
  flex h-8 w-64 items-center gap-2 rounded-lg border bg-popover px-2
  text-popover-foreground shadow-md
`;

export type ViewGhostProps = { readonly title: string };

export const ViewGhost = ({ title }: ViewGhostProps) => (
  <GhostHead>
    <GripVertical aria-hidden className="size-4 text-muted-foreground" />
    <ViewLabel>{title}</ViewLabel>
  </GhostHead>
);

const HEAD_TITLE =
  "h-full min-w-0 flex-1 gap-1.5 border border-transparent px-2";

const ViewToggle = tw(Button, [
  HEAD_TITLE,
  "justify-start rounded-none aria-expanded:bg-transparent",
  "aria-expanded:hover:bg-muted aria-expanded:group-hover/head:bg-muted",
  "group-hover/head:bg-muted",
]);

const ViewTitle = tw.div(["flex items-center", HEAD_TITLE]);

const Chevron = tw(ChevronRight, "size-3.5 transition-transform", {
  variants: { $open: "rotate-90" },
});

const PinIcon = tw(Pin, "size-3.5", {
  variants: { $pinned: "fill-current" },
});

type ViewPaneProps<Id extends string> = {
  readonly id: Id;
  readonly spec: NonNullable<ViewSpec>;
  readonly to: ViewSide | null;
  readonly alone: boolean;
  readonly defaultSize?: string;
  readonly folded: boolean;
  readonly onFold: (id: Id, folded: boolean) => void;
  readonly dragging: boolean;
  readonly mark: "before" | "after" | null;
  readonly onMove: (id: Id, side: ViewSide) => void;
  /** The side's own controls, when this head stands in for the side's head. */
  readonly sideControls?: ReactNode;
};

type FoldProps<Id extends string> = Pick<
  ViewPaneProps<Id>,
  "id" | "alone" | "folded" | "onFold"
>;

function useFold<Id extends string>(
  ref: ReturnType<typeof usePanelRef>,
  { id, alone, folded, onFold }: FoldProps<Id>,
) {
  const [collapsed, setCollapsed] = useState(folded && !alone);
  const synced = useRef(false);

  useEffect(() => {
    const panel = ref.current;
    if (panel && !alone && folded !== panel.isCollapsed()) {
      if (folded) panel.collapse();
      else panel.expand();
    }
    synced.current = true;
  }, [alone, folded, ref]);

  const onResize = () => {
    const now = ref.current?.isCollapsed() ?? false;
    setCollapsed(now);
    if (synced.current && !alone) onFold(id, now);
  };

  return { collapsed, onResize } as const;
}

function useTouched() {
  const head = useRef<HTMLElement | null>(null);
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (!touched) return;
    const away = (e: PointerEvent) => {
      if (!(e.target instanceof Node && head.current?.contains(e.target))) {
        setTouched(false);
      }
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [touched]);

  return { head, touched, touch: () => setTouched(true) } as const;
}

type ViewPaneHeadingProps = {
  readonly alone: boolean;
  readonly collapsed: boolean;
  readonly spec: NonNullable<ViewSpec>;
  readonly onToggle: () => void;
};

const ViewPaneHeading = ({
  alone,
  collapsed,
  spec,
  onToggle,
}: ViewPaneHeadingProps) =>
  alone ? (
    <ViewTitle>
      {spec.icon}
      <ViewLabel>{spec.title}</ViewLabel>
    </ViewTitle>
  ) : (
    <ViewToggle variant="ghost" aria-expanded={!collapsed} onClick={onToggle}>
      <Chevron aria-hidden $open={!collapsed} />
      {spec.icon}
      <ViewLabel>{spec.title}</ViewLabel>
    </ViewToggle>
  );

function ViewPane<Id extends string>({
  id,
  spec,
  to,
  alone,
  defaultSize,
  folded,
  onFold,
  dragging,
  mark,
  onMove,
  sideControls,
}: ViewPaneProps<Id>) {
  const ref = usePanelRef();
  const drag = useDraggable({ id });
  const drop = useDroppable({ id });
  const { collapsed, onResize } = useFold(ref, { id, alone, folded, onFold });
  const { title } = spec;
  const { head, touched, touch } = useTouched();

  return (
    <ResizablePanel
      id={id}
      panelRef={ref}
      elementRef={drop.setNodeRef}
      defaultSize={defaultSize}
      collapsible={!alone}
      collapsedSize={VIEW_HEAD}
      minSize="6rem"
      onResize={onResize}
      className="relative flex flex-col"
    >
      {mark && <DropMark aria-hidden $edge={mark} />}
      <ViewHead
        ref={(node) => {
          drag.setNodeRef(node);
          head.current = node;
        }}
        data-dragging={dragging || undefined}
        data-touched={touched || undefined}
        onPointerDown={touch}
        $lone={!!sideControls}
      >
        <ViewPaneHeading
          alone={alone}
          collapsed={collapsed}
          spec={spec}
          onToggle={() =>
            collapsed ? ref.current?.expand() : ref.current?.collapse()
          }
        />
        <ViewActions $float={!sideControls}>
          {!sideControls && spec.actions}
          {to && (
            <IconAction
              label={`Move ${title} to the ${sideName(to)}`}
              onClick={() => onMove(id, to)}
            >
              {to === "secondary" ? (
                <ArrowRight className="size-3.5" />
              ) : (
                <ArrowLeft className="size-3.5" />
              )}
            </IconAction>
          )}
          <IconAction
            ref={drag.setActivatorNodeRef}
            label={`Drag ${title}`}
            tip="Drag to move"
            className={GRIP}
            {...drag.attributes}
            {...drag.listeners}
          >
            <GripVertical className="size-3.5" />
          </IconAction>
        </ViewActions>
        {sideControls && spec.actions}
        {sideControls}
      </ViewHead>
      <div hidden={collapsed} className="min-h-0 flex-1 overflow-y-auto">
        {spec.body}
      </div>
    </ResizablePanel>
  );
}

export type TreeViewProps = { readonly children: ReactNode };

export const TreeView = ({ children }: TreeViewProps) => (
  <SidebarGroup>
    <SidebarGroupContent>{children}</SidebarGroupContent>
  </SidebarGroup>
);

export type ViewStackProps = {
  readonly views: Readonly<Record<string, ViewSpec>>;
};

export const ViewStack = ({ views }: ViewStackProps) => (
  <>
    {Object.entries(views).map(
      ([id, spec]) =>
        spec && (
          <section key={id} aria-label={spec.title}>
            <ViewHead>
              <ViewTitle>
                {spec.icon}
                <ViewLabel>{spec.title}</ViewLabel>
              </ViewTitle>
              <ViewActions>{spec.actions}</ViewActions>
            </ViewHead>
            {spec.body}
          </section>
        ),
    )}
  </>
);

type SideBarProps<Id extends string> = {
  readonly layoutId: string;
  readonly side: ViewSide;
  readonly title: string;
  readonly head?: ViewsSide["head"];
  readonly headEnd?: ReactNode;
  readonly onClose: () => void;
  readonly pinned?: boolean;
  readonly setPinned?: (pinned: boolean) => void;
  readonly views: readonly Id[];
  readonly specs: Readonly<Record<Id, ViewSpec>>;
  readonly placement: Placement<Id>;
  readonly hasOther: boolean;
  readonly active: Id | null;
  readonly hover: ViewHover<Id> | null;
  readonly collapsed: readonly Id[];
  readonly onFold: (id: Id, folded: boolean) => void;
  readonly onMove: (id: Id, side: ViewSide) => void;
  readonly resets: number;
};

const markOf = <Id extends string>(hover: ViewHover<Id> | null, id: Id) =>
  hover?.over === id ? (hover.drop.after ? "after" : "before") : null;

const SideRoot = tw(Sidebar)`@container/side size-full`;
const HeadControls = tw.div`ml-auto flex shrink-0 items-center gap-1`;
const HeadExtra = tw.div`hidden min-w-0 items-center @3xs/side:flex`;

const SpineView = tw.button`
  flex w-full flex-col items-center gap-2 rounded-md py-2 text-muted-foreground outline-none
  hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring
  [&_svg]:size-3.5
`;
const SpineLabel = tw(ViewLabel)`text-current [writing-mode:vertical-rl]`;

type SideHeadProps = Pick<
  SideBarProps<string>,
  "side" | "title" | "head" | "headEnd" | "onClose" | "pinned" | "setPinned"
>;

type SideControlsProps = Omit<SideHeadProps, "head" | "headEnd">;

const SideControls = ({
  side,
  title,
  onClose,
  pinned,
  setPinned,
}: SideControlsProps) => (
  <HeadControls>
    {setPinned && (
      <IconAction
        label={pinned ? `Unpin ${title}` : `Pin ${title}`}
        tip={
          pinned
            ? "Docked: shares the screen. Unpin to float it over the screen"
            : "Floating: a sheet over the screen. Pin to dock it"
        }
        aria-pressed={pinned}
        onClick={() => setPinned(!pinned)}
      >
        <PinIcon $pinned={pinned} />
      </IconAction>
    )}
    <IconAction label={`Collapse ${title}`} onClick={onClose}>
      {side === "primary" ? (
        <ChevronsLeft className="size-3.5" />
      ) : (
        <ChevronsRight className="size-3.5" />
      )}
    </IconAction>
  </HeadControls>
);

function SideHead({ head, headEnd, ...controls }: SideHeadProps) {
  if (head === false) return null;
  return (
    <SidebarHeader className="h-12 shrink-0 flex-row items-center gap-2 border-b border-sidebar-border pr-2 pl-4">
      {head ?? (
        <ViewLabel className="min-w-0 truncate">{controls.title}</ViewLabel>
      )}
      {headEnd && <HeadExtra>{headEnd}</HeadExtra>}
      <SideControls {...controls} />
    </SidebarHeader>
  );
}

function SideBar<Id extends string>({
  layoutId,
  side,
  title,
  head,
  headEnd,
  onClose,
  pinned,
  setPinned,
  views,
  specs,
  placement,
  hasOther,
  active,
  hover,
  collapsed,
  onFold,
  onMove,
  resets,
}: SideBarProps<Id>) {
  const layout = useDefaultLayout({
    id: `${layoutId}-${side}`,
    panelIds: [...views],
    storage: safeStorage("local"),
  });
  const sized = views.length > 1 && views.every((id) => specs[id]?.defaultSize);
  const controls = { side, title, onClose, pinned, setPinned };
  // One view needs one head: its own, with the side's controls in it.
  const isLone = views.length === 1 && head === undefined && !headEnd;

  return (
    <SideRoot collapsible="none" role="complementary" aria-label={title}>
      {!isLone && <SideHead {...controls} head={head} headEnd={headEnd} />}
      {views.length ? (
        <ResizablePanelGroup
          key={`${views.join()}#${resets}`}
          id={`${layoutId}-${side}`}
          orientation="vertical"
          defaultLayout={layout.defaultLayout}
          onLayoutChanged={layout.onLayoutChanged}
          className="min-h-0 flex-1"
        >
          {views.map((id, index) => {
            const spec = specs[id];
            return (
              spec && (
                <Fragment key={id}>
                  {index > 0 && <ResizableHandle />}
                  <ViewPane
                    id={id}
                    spec={spec}
                    to={hasOther ? otherSide(sideOf(placement, id)) : null}
                    alone={views.length === 1}
                    defaultSize={sized ? spec.defaultSize : undefined}
                    folded={collapsed.includes(id)}
                    onFold={onFold}
                    dragging={active === id}
                    mark={markOf(hover, id)}
                    onMove={onMove}
                    sideControls={
                      isLone ? <SideControls {...controls} /> : undefined
                    }
                  />
                </Fragment>
              )
            );
          })}
        </ResizablePanelGroup>
      ) : (
        <p className="p-4 text-xs text-muted-foreground">
          No views here. Drag one across, or use the arrow on its header.
        </p>
      )}
    </SideRoot>
  );
}

const SideOutline = tw.div`
  pointer-events-none absolute inset-0 z-10 ring-2 ring-maple-seal ring-inset
`;

type SideSlotProps = {
  readonly side: ViewSide;
  readonly open: boolean;
  readonly over: boolean;
  readonly children: ReactNode;
};

function SideSlot({ side, open, over, children }: SideSlotProps) {
  const { setNodeRef } = useDroppable({
    id: side,
    data: { side },
    disabled: !open,
  });

  return (
    <div ref={setNodeRef} className="relative size-full">
      {children}
      {over && <SideOutline aria-hidden />}
    </div>
  );
}

const EdgeZone = tw.div(
  `absolute inset-y-0 z-20 flex w-24 items-center justify-center border-maple-seal border-dashed
   bg-background/90 p-2 text-center text-xs text-muted-foreground data-over:bg-muted`,
  {
    variants: {
      $side: { primary: "left-0 border-r", secondary: "right-0 border-l" },
      $shown: { true: "visible", false: "pointer-events-none invisible" },
    },
    defaultVariants: { $side: "primary", $shown: false },
  },
);

type DropEdgeProps = {
  readonly side: ViewSide;
  readonly shown: boolean;
  readonly over: boolean;
};

function DropEdge({ side, shown, over }: DropEdgeProps) {
  const { setNodeRef } = useDroppable({ id: `${side}-edge`, data: { side } });

  return (
    <EdgeZone
      ref={setNodeRef}
      aria-hidden
      $side={side}
      $shown={shown}
      data-over={over || undefined}
    >
      Drop to open the {sideName(side)}
    </EdgeZone>
  );
}

type DropEdgesProps = {
  readonly shut: Readonly<Record<ViewSide, boolean>>;
  readonly shown: boolean;
  readonly hover: ViewHover<string> | null;
};

const DropEdges = ({ shut, shown, hover }: DropEdgesProps) => (
  <>
    {shut.primary && (
      <DropEdge side="primary" shown={shown} over={hover?.over === "primary"} />
    )}
    {shut.secondary && (
      <DropEdge
        side="secondary"
        shown={shown}
        over={hover?.over === "secondary"}
      />
    )}
  </>
);

export type ViewsLayout = {
  readonly hasPrimary: boolean;
  readonly hasSecondary: boolean;
  readonly reset: () => void;
};

export type ViewsSide = SideBarFlag & {
  readonly title?: string;
  readonly head?: ReactNode | false;
  readonly headEnd?: ReactNode;
  readonly rail?: boolean;
  readonly pinned?: boolean;
  readonly setPinned?: (pinned: boolean) => void;
};

type FromLayout = ReactNode | ((layout: ViewsLayout) => ReactNode);

export type ViewsProps<Id extends string> = Omit<
  WorkbenchProps,
  "primary" | "secondary" | "overlay" | "status" | "beside"
> & {
  readonly views: Readonly<Record<Id, ViewSpec>>;
  readonly defaultPlacement: Placement<Id>;
  readonly storageKey: string;
  readonly primary: ViewsSide;
  readonly secondary?: ViewsSide;
  readonly status?: FromLayout;
  readonly beside?: FromLayout;
};

const resolve = (value: FromLayout, layout: ViewsLayout) =>
  typeof value === "function" ? value(layout) : value;

type SideProps<Id extends string> = {
  readonly side: ViewSide;
  readonly flag: ViewsSide;
  readonly over: boolean;
  readonly ids: readonly Id[];
  readonly bar: Omit<
    SideBarProps<Id>,
    | "side"
    | "title"
    | "head"
    | "headEnd"
    | "views"
    | "onClose"
    | "pinned"
    | "setPinned"
  >;
};

const nameOf = (side: ViewSide, flag: ViewsSide) =>
  flag.title ?? sideName(side);

type ViewRailProps<Id extends string> = Pick<
  SideProps<Id>,
  "side" | "flag" | "ids"
> & {
  readonly bar: SideProps<Id>["bar"];
};

function ViewRail<Id extends string>({
  side,
  flag,
  ids,
  bar,
}: ViewRailProps<Id>) {
  const tipSide = side === "primary" ? "right" : "left";
  const name = nameOf(side, flag);
  return (
    <fieldset
      aria-label={`${name} views`}
      className="m-0 flex w-full min-w-0 flex-col gap-1 border-0 px-1 py-0"
    >
      <IconAction
        label={`Expand ${name}`}
        tipSide={tipSide}
        onClick={() => flag.setOpen(true)}
      >
        {side === "primary" ? (
          <ChevronsRight className="size-3.5" />
        ) : (
          <ChevronsLeft className="size-3.5" />
        )}
      </IconAction>
      {ids.map((id) => {
        const spec = bar.specs[id];
        return (
          <SpineView
            key={id}
            type="button"
            onClick={() => {
              for (const other of ids) bar.onFold(other, other !== id);
              flag.setOpen(true);
            }}
          >
            {spec?.icon}
            <SpineLabel>{spec?.title ?? id}</SpineLabel>
          </SpineView>
        );
      })}
    </fieldset>
  );
}

function Side<Id extends string>({
  side,
  flag,
  over,
  ids,
  bar,
}: SideProps<Id>) {
  const name = nameOf(side, flag);
  return (
    <SidePanel
      side={side}
      open={flag.open}
      setOpen={flag.setOpen}
      rail={
        flag.rail !== false && (
          <ViewRail side={side} flag={flag} ids={ids} bar={bar} />
        )
      }
      floating={flag.pinned === false}
      onDock={() => flag.setPinned?.(true)}
      label={name}
      resets={bar.resets}
    >
      <SideSlot side={side} open={flag.open} over={over}>
        <SideBar
          {...bar}
          side={side}
          title={name}
          head={flag.head}
          headEnd={flag.headEnd}
          onClose={() => flag.setOpen(false)}
          pinned={flag.pinned}
          setPinned={flag.setPinned}
          views={ids}
        />
      </SideSlot>
    </SidePanel>
  );
}

type StateOptions<Id extends string> = Pick<
  ViewsProps<Id>,
  | "views"
  | "defaultPlacement"
  | "storageKey"
  | "layoutId"
  | "primary"
  | "secondary"
>;

function useViewsState<Id extends string>({
  views,
  defaultPlacement,
  storageKey,
  layoutId,
  primary,
  secondary,
}: StateOptions<Id>) {
  const ids = Object.keys(views).filter((key): key is Id => key in views);
  const { placement, collapsed, move, fold, reset } = usePlacement(storageKey, {
    ids,
    defaults: defaultPlacement,
  });
  const on = shownOn(placement, (id) => !!views[id], !secondary);
  const hasPrimary = on.primary.length > 0;
  const hasSecondary = on.secondary.length > 0;

  const flags = { primary, secondary };
  const drag = useViewDrag({
    ids,
    placement,
    lone: secondary ? null : on.primary,
    titleOf: (id) => views[id]?.title ?? id,
    move,
    reveal: (side) => flags[side]?.setOpen(true),
  });

  const [resets, setResets] = useState(0);
  const resetAll = () => {
    forgetLayouts([layoutId, `${layoutId}-primary`, `${layoutId}-secondary`]);
    reset();
    for (const flag of [primary, secondary]) {
      flag?.setOpen(flag.pinned !== false);
    }
    setResets((count) => count + 1);
  };

  const layout: ViewsLayout = { hasPrimary, hasSecondary, reset: resetAll };
  const bar = {
    layoutId,
    specs: views,
    placement,
    hasOther: !!secondary,
    active: drag.active,
    hover: drag.hover,
    collapsed,
    onFold: fold,
    onMove: move,
    resets,
  };
  const held = drag.active ? views[drag.active] : null;

  return { on, hasPrimary, hasSecondary, layout, bar, drag, held } as const;
}

export function Views<Id extends string>({
  views,
  defaultPlacement,
  storageKey,
  primary,
  secondary,
  status,
  beside,
  layoutId,
  children,
  ...workbench
}: ViewsProps<Id>) {
  const { on, hasPrimary, hasSecondary, layout, bar, drag, held } =
    useViewsState({
      views,
      defaultPlacement,
      storageKey,
      layoutId,
      primary,
      secondary,
    });
  const over = (side: ViewSide) => drag.hover?.over === side;

  return (
    <DndContext {...drag.context}>
      <Workbench
        layoutId={layoutId}
        {...workbench}
        primary={
          hasPrimary && (
            <Side
              side="primary"
              flag={primary}
              over={over("primary")}
              ids={on.primary}
              bar={bar}
            />
          )
        }
        secondary={
          secondary &&
          hasSecondary && (
            <Side
              side="secondary"
              flag={secondary}
              over={over("secondary")}
              ids={on.secondary}
              bar={bar}
            />
          )
        }
        overlay={
          <DropEdges
            shut={{
              primary: !(hasPrimary && primary.open),
              secondary: !!secondary && !(hasSecondary && secondary.open),
            }}
            shown={!!held}
            hover={drag.hover}
          />
        }
        beside={beside && resolve(beside, layout)}
        status={status && resolve(status, layout)}
      >
        {children}
      </Workbench>
      <DragOverlay dropAnimation={null}>
        {held && <ViewGhost title={held.title} />}
      </DragOverlay>
    </DndContext>
  );
}
