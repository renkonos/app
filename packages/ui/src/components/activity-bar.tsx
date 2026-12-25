import tw from "@styled-cva/react";
import { Pin } from "lucide-react";
import {
  type CSSProperties,
  createContext,
  type FocusEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useDelay } from "../hooks/gesture.internal";
import { useActiveMark } from "../hooks/use-active-mark";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "./ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

const ExpandedContext = createContext(false);

export const useActivityBarExpanded = () => useContext(ExpandedContext);

export const ActivityRailButton = tw(
  SidebarMenuButton,
  `relative mx-1.5 my-0.5 h-9 w-[calc(100%-0.75rem)] rounded-md px-2
  [&>svg]:size-5! [&>svg]:text-muted-foreground
  hover:[&>svg]:text-foreground data-active:[&>svg]:text-foreground
  data-active:[--icon-seed:var(--maple-seal)]
  group-data-[collapsible=icon]:mx-auto
  group-data-[collapsible=icon]:size-9!
  group-data-[collapsible=icon]:justify-center
  group-data-[collapsible=icon]:[&>span:last-child]:sr-only`,
);

export type ActivityItemProps = {
  readonly label: string;
  readonly active: boolean;
  readonly link: ReactElement;
};

export const ActivityItem = ({ label, active, link }: ActivityItemProps) => {
  const { isMobile } = useSidebar();
  const expanded = useContext(ExpandedContext);
  const button = <ActivityRailButton isActive={active} render={link} />;

  return (
    <SidebarMenuItem>
      {isMobile || expanded ? (
        button
      ) : (
        <Tooltip>
          <TooltipTrigger render={button} />
          <TooltipContent side="right" align="center">
            {label}
          </TooltipContent>
        </Tooltip>
      )}
    </SidebarMenuItem>
  );
};

export type ActivityBarProps = {
  readonly header?: ReactNode;
  readonly children: ReactNode;
  readonly footer?: ReactNode;
  readonly expanded?: boolean;
  readonly onExpandedChange?: (expanded: boolean) => void;
  readonly expandOn?: "click" | "hover";
  readonly className?: string;
};

const OPEN_MS = 120;
const CLOSE_MS = 250;

type PinProps = {
  readonly pinned: boolean;
  readonly onChange: (pinned: boolean) => void;
};

function useHoverPeek(enabled: boolean) {
  const [peeking, setPeeking] = useState(false);
  const delay = useDelay();
  const inside = useRef({ pointer: false, focus: false });
  const to = (key: "pointer" | "focus", on: boolean) => {
    inside.current[key] = on;
    const next = inside.current.pointer || inside.current.focus;
    delay.set(() => setPeeking(next), next ? OPEN_MS : CLOSE_MS);
  };
  const dismiss = () => {
    delay.clear();
    inside.current = { pointer: false, focus: false };
    setPeeking(false);
  };
  useEffect(() => {
    if (!enabled) dismiss();
  });
  if (!enabled) return { peeking: false, handlers: {}, dismiss } as const;
  const handlers = {
    onPointerEnter: () => to("pointer", true),
    onPointerLeave: () => to("pointer", false),
    onFocus: () => to("focus", true),
    onBlur: (event: FocusEvent<HTMLElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget)) {
        to("focus", false);
      }
    },
  };
  return { peeking, handlers, dismiss } as const;
}

const PinIcon = tw(Pin, "", { variants: { $pinned: "fill-current" } });

function RailPin({ pinned, onChange }: PinProps) {
  const expanded = useContext(ExpandedContext);
  const label = pinned ? "Unpin" : "Pin open";
  const button = (
    <ActivityRailButton aria-pressed={pinned} onClick={() => onChange(!pinned)}>
      <PinIcon $pinned={pinned} aria-hidden />
      <span>{label}</span>
    </ActivityRailButton>
  );

  return (
    <SidebarMenu className="gap-0">
      <SidebarMenuItem>
        {expanded ? (
          button
        ) : (
          <Tooltip>
            <TooltipTrigger render={button} />
            <TooltipContent side="right" align="center">
              {label}
            </TooltipContent>
          </Tooltip>
        )}
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

const Dock = tw.div("relative flex shrink-0 [--sidebar-width-icon:3rem]", {
  variants: {
    $expanded: {
      true: "w-(--rail-width,var(--sidebar-width))",
      false: "w-(--sidebar-width-icon)",
    },
  },
});

const Rail = tw(
  Sidebar,
  `
  group absolute inset-y-0 left-0 z-30
  bg-sidebar text-sidebar-foreground
  overflow-visible
  [--sidebar-width-icon:3rem]
  [&_[data-sidebar=group]]:p-0
`,
  {
    variants: {
      $expanded: {
        true: [
          "w-[var(--rail-width,var(--sidebar-width))]",
          "[&_[data-slot=sidebar-group-label]]:px-4",
        ],
        false: "w-(--sidebar-width-icon)",
      },
      $peek: { true: "z-40 shadow-md", false: "shadow-none" },
    },
  },
);

const RAIL_MAX = "18rem";

function useRailFit(shown: boolean, host: RefObject<HTMLElement | null>) {
  const [fit, setFit] = useState<string>();
  useLayoutEffect(() => {
    const node = host.current;
    const parent = node?.parentElement;
    if (!shown || !node || !parent) return;
    const measure = () => {
      const ghost = node.cloneNode(true) as HTMLElement;
      ghost.setAttribute("aria-hidden", "true");
      ghost.inert = true;
      ghost.style.cssText =
        "width:max-content;transition:none;visibility:hidden;pointer-events:none";
      parent.append(ghost);
      const width = Math.ceil(ghost.getBoundingClientRect().width);
      ghost.remove();
      setFit(width > 0 ? `min(${width}px, ${RAIL_MAX})` : undefined);
    };
    measure();
    const watch = new MutationObserver(measure);
    watch.observe(node, {
      childList: true,
      characterData: true,
      subtree: true,
    });
    const fonts = document.fonts;
    fonts?.addEventListener("loadingdone", measure);
    return () => {
      watch.disconnect();
      fonts?.removeEventListener("loadingdone", measure);
    };
  }, [shown, host]);
  return fit;
}

/* As high as the card header beside it, with its two borders. */
const Head = tw(SidebarHeader)`
  h-12.5 shrink-0 flex-row items-center gap-0 p-0
`;
const Foot = tw(SidebarFooter)`gap-0 px-0 py-1`;

const Mark = tw.span(
  "pointer-events-none absolute top-0 left-0 z-10 w-[3px] rounded-r-full bg-maple-seal opacity-0",
);

export function ActivityBar({
  header,
  children,
  footer,
  expanded = false,
  onExpandedChange,
  expandOn = "click",
  className,
}: ActivityBarProps) {
  const { peeking, handlers, dismiss } = useHoverPeek(expandOn === "hover");
  const change = (next: boolean) => {
    if (!next) dismiss();
    onExpandedChange?.(next);
  };
  const shown = expanded || peeking;
  const { host, mark } = useActiveMark<HTMLDivElement, HTMLSpanElement>(
    '[data-sidebar="menu-button"][data-active]',
    6,
  );
  const fit = useRailFit(shown, host);

  return (
    <ExpandedContext value={shown}>
      <Dock
        $expanded={expanded}
        style={fit ? ({ "--rail-width": fit } as CSSProperties) : undefined}
        className={className}
        {...handlers}
      >
        <Rail
          ref={host}
          collapsible="none"
          data-collapsible={shown ? "" : "icon"}
          $expanded={shown}
          $peek={shown && !expanded}
        >
          {header && <Head>{header}</Head>}
          <SidebarContent className="gap-0">{children}</SidebarContent>
          <Foot>
            {footer}
            {onExpandedChange && (
              <RailPin pinned={expanded} onChange={change} />
            )}
          </Foot>
          <Mark ref={mark} aria-hidden />
        </Rail>
      </Dock>
    </ExpandedContext>
  );
}
