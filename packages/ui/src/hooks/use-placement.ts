import {
  defaultLayout,
  type Layout,
  movedView,
  type PlacementSpec,
  parseLayout,
  type ViewSide,
} from "./placement.internal";
import { usePersisted } from "./use-persisted";

export type {
  Placement,
  PlacementSpec,
  ViewSide,
} from "./placement.internal";

export function usePlacement<Id extends string>(
  storageKey: string,
  spec: PlacementSpec<Id>,
) {
  const [layout, setLayout] = usePersisted<Layout<Id>>("local", storageKey, {
    parse: (raw) => parseLayout(raw, spec),
    serialize: ({ placement, collapsed }) =>
      JSON.stringify({ ...placement, collapsed }),
  });

  const move = (id: Id, side: ViewSide, index = Number.POSITIVE_INFINITY) =>
    setLayout((current) => {
      const placement = movedView(current.placement, id, side, index);
      return placement === current.placement
        ? current
        : { ...current, placement };
    });

  const fold = (id: Id, folded: boolean) =>
    setLayout((current) => {
      if (current.collapsed.includes(id) === folded) return current;
      const collapsed = folded
        ? [...current.collapsed, id]
        : current.collapsed.filter((each) => each !== id);
      return { ...current, collapsed };
    });

  const reset = () => setLayout(defaultLayout(spec));

  return { ...layout, move, fold, reset } as const;
}
