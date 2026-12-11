export type ViewSide = "primary" | "secondary";

export type Placement<Id extends string> = Readonly<
  Record<ViewSide, readonly Id[]>
>;

export type PlacementSpec<Id extends string> = {
  readonly ids: readonly Id[];
  readonly defaults: Placement<Id>;
};

export const otherSide = (side: ViewSide): ViewSide =>
  side === "primary" ? "secondary" : "primary";

export const isSide = (value: unknown): value is ViewSide =>
  value === "primary" || value === "secondary";

export const sideOf = <Id extends string>(
  placement: Placement<Id>,
  id: Id,
): ViewSide => (placement.primary.includes(id) ? "primary" : "secondary");

export const shownOn = <Id extends string>(
  placement: Placement<Id>,
  has: (id: Id) => boolean,
  single: boolean,
): Placement<Id> => {
  const shown = (side: ViewSide) => placement[side].filter(has);
  return {
    primary: single
      ? [...shown("primary"), ...shown("secondary")]
      : shown("primary"),
    secondary: single ? [] : shown("secondary"),
  };
};

const sameList = <Id extends string>(a: readonly Id[], b: readonly Id[]) =>
  a.length === b.length && a.every((id, i) => id === b[i]);

export const movedView = <Id extends string>(
  placement: Placement<Id>,
  id: Id,
  side: ViewSide,
  index: number,
): Placement<Id> => {
  const without = (list: readonly Id[]) => list.filter((each) => each !== id);
  const rest = without(placement[side]);
  const at = Math.max(0, Math.min(index, rest.length));
  const target = [...rest.slice(0, at), id, ...rest.slice(at)];

  const moved: Placement<Id> = {
    primary: side === "primary" ? target : without(placement.primary),
    secondary: side === "secondary" ? target : without(placement.secondary),
  };
  return sameList(moved.primary, placement.primary) &&
    sameList(moved.secondary, placement.secondary)
    ? placement
    : moved;
};

export type ViewDrop = {
  readonly side: ViewSide;
  readonly index: number;
  readonly after: boolean;
};

const lastOf = (side: ViewSide): ViewDrop => ({
  side,
  index: Number.POSITIVE_INFINITY,
  after: true,
});

const pastLast = <Id extends string>(
  placement: Placement<Id>,
  id: Id,
  lone: readonly Id[],
): ViewDrop | null => {
  const last = lone.at(-1);
  if (last === id) return null;
  if (last === undefined) return lastOf("primary");
  const side = sideOf(placement, last);
  const rest = placement[side].filter((each) => each !== id);
  return { side, index: rest.indexOf(last) + 1, after: true };
};

export const dropAt = <Id extends string>(
  placement: Placement<Id>,
  id: Id,
  over: Id | ViewSide,
  below: boolean,
  lone: readonly Id[] | null = null,
): ViewDrop | null => {
  if (over === id) return null;
  if (isSide(over)) return lone ? pastLast(placement, id, lone) : lastOf(over);

  const side = sideOf(placement, over);
  const after =
    sideOf(placement, id) === side
      ? placement[side].indexOf(id) < placement[side].indexOf(over)
      : below;
  const rest = placement[side].filter((each) => each !== id);
  return { side, index: rest.indexOf(over) + (after ? 1 : 0), after };
};

export type Layout<Id extends string> = {
  readonly placement: Placement<Id>;
  readonly collapsed: readonly Id[];
};

export const defaultLayout = <Id extends string>({
  defaults,
}: PlacementSpec<Id>): Layout<Id> => ({
  placement: defaults,
  collapsed: [],
});

export const parseLayout = <Id extends string>(
  raw: string | null,
  spec: PlacementSpec<Id>,
): Layout<Id> => {
  try {
    const stored: unknown = JSON.parse(raw ?? "null");
    if (typeof stored !== "object" || stored === null) {
      return defaultLayout(spec);
    }

    const isId = (value: unknown): value is Id =>
      spec.ids.some((id) => id === value);
    const seen = new Set<Id>();
    const listed = (side: ViewSide): Id[] => {
      const value: unknown = Reflect.get(stored, side);
      return !Array.isArray(value)
        ? []
        : value.filter((id): id is Id => {
            if (!isId(id) || seen.has(id)) return false;
            seen.add(id);
            return true;
          });
    };
    const lists = {
      primary: listed("primary"),
      secondary: listed("secondary"),
    };

    for (const id of spec.ids) {
      if (seen.has(id)) continue;
      const value: unknown = Reflect.get(stored, id);
      const fallback = spec.defaults.primary.includes(id)
        ? "primary"
        : "secondary";
      lists[isSide(value) ? value : fallback].push(id);
    }

    const folded: unknown = Reflect.get(stored, "collapsed");
    const collapsed = Array.isArray(folded)
      ? spec.ids.filter((id) => folded.includes(id))
      : [];
    return { placement: lists, collapsed };
  } catch {
    return defaultLayout(spec);
  }
};
