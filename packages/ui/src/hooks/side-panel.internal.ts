export const SIDE_BAR = {
  collapsible: true,
  collapsedSize: 0,
  minSize: "16rem",
  maxSize: "34rem",
  collapsedThreshold: "4rem",
};

export const SNAP = "flex 180ms ease-out";
export const SNAP_MS = 220;

const SYNC_FRAMES = 60;
const FIT_SLOP = 2;

export type SidePanelLayout = {
  readonly rem: (length: string) => number;
  readonly width: (slot: HTMLElement) => number;
  readonly clipped: (slot: HTMLElement) => boolean;
};

export const pageLayout: SidePanelLayout = {
  rem: (length) =>
    Number.parseFloat(length) *
    Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
  width: (slot) => slot.getBoundingClientRect().width,
  clipped: (slot) =>
    Array.from(slot.querySelectorAll("*")).some(
      (node) =>
        getComputedStyle(node).textOverflow === "ellipsis" &&
        node.scrollWidth > node.clientWidth + 1,
    ),
};

export const fitWidth = (
  slot: HTMLElement | null,
  layout: SidePanelLayout = pageLayout,
) => {
  if (!slot) return null;
  const fits = (width: number) => {
    slot.style.width = `${width}px`;
    return !layout.clipped(slot);
  };
  const narrowest = (lo: number, hi: number): number => {
    const mid = Math.floor((lo + hi) / 2);
    if (hi - lo <= 1) return hi;
    return fits(mid) ? narrowest(lo, mid) : narrowest(mid, hi);
  };
  const [min, max] = [
    layout.rem(SIDE_BAR.minSize),
    layout.rem(SIDE_BAR.maxSize),
  ];
  const width = fits(min) ? min : fits(max) ? narrowest(min, max) : max;
  slot.style.width = "";
  return Math.ceil(width);
};

export const ease = (node: HTMLElement | null) => {
  if (!node || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  node.style.transition = SNAP;
  setTimeout(() => {
    node.style.transition = "";
  }, SNAP_MS);
};

type ResizableHandleApi = {
  resize: (size: string) => void;
};

type ResizableRef = {
  readonly current: ResizableHandleApi | null;
};

type FitProps = {
  readonly slot: HTMLElement | null;
  readonly node: HTMLElement | null;
  readonly panel: ResizableRef;
  readonly shut: () => void;
};

export const fitSideBar = (
  { slot, node, panel, shut }: FitProps,
  layout: SidePanelLayout = pageLayout,
) => {
  const current = slot ? layout.width(slot) : 0;
  const width = fitWidth(slot, layout);
  if (width === null || Math.abs(width - current) <= FIT_SLOP) return shut();
  ease(node);
  panel.current?.resize(`${width}px`);
};

type PanelBox = {
  readonly left: number;
  readonly right: number;
  readonly width: number;
};

export const pullOf = (
  box: PanelBox,
  x: number,
  side: "primary" | "secondary",
  min: number,
  band: number,
) => {
  const held = box.width <= min + 1;
  const past = side === "primary" ? box.left + min - x : x - (box.right - min);
  const pulled =
    held && box.width >= min - 1 ? Math.min(Math.max(past / band, 0), 1) : 0;
  return { held, pulled } as const;
};

export type PanelHandle = {
  expand: () => void;
  collapse: () => void;
  isCollapsed: () => boolean;
};

type PanelRef = { readonly current: PanelHandle | null };

export const settlePanel = (
  panel: PanelRef,
  open: boolean,
  frames = SYNC_FRAMES,
) => {
  const sync = () =>
    open ? panel.current?.expand() : panel.current?.collapse();
  const settled = () => panel.current?.isCollapsed() === !open;
  const id = setTimeout(sync);
  const pending = { frame: 0, left: frames };
  const retry = () => {
    if (!settled()) sync();
    if (!settled() && --pending.left > 0) {
      pending.frame = requestAnimationFrame(retry);
    }
  };
  pending.frame = requestAnimationFrame(retry);
  return () => {
    clearTimeout(id);
    cancelAnimationFrame(pending.frame);
  };
};

const SAVED_LAYOUT = "react-resizable-panels:";

export const forgetLayouts = (ids: readonly string[]) => {
  try {
    const keys = Array.from({ length: localStorage.length }, (_, index) =>
      localStorage.key(index),
    );
    const saved = (key: string) =>
      ids.some(
        (id) =>
          key === `${SAVED_LAYOUT}${id}` ||
          key.startsWith(`${SAVED_LAYOUT}${id}:`),
      );
    for (const key of keys) if (key && saved(key)) localStorage.removeItem(key);
  } catch {
    /* Nothing was kept. */
  }
};

export const onceOpen = (
  panel: PanelRef,
  then: () => void,
  frames = SYNC_FRAMES,
) => {
  const pending = { frame: 0, left: frames };
  const check = () => {
    if (panel.current && !panel.current.isCollapsed()) return then();
    if (--pending.left > 0) pending.frame = requestAnimationFrame(check);
  };
  pending.frame = requestAnimationFrame(check);
  return () => cancelAnimationFrame(pending.frame);
};
