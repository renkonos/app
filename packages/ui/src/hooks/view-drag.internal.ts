import {
  type Announcements,
  type CollisionDetection,
  type DragMoveEvent,
  type Over,
  pointerWithin,
  rectIntersection,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import { useState } from "react";
import { useDragSensors } from "./gesture.internal";
import {
  dropAt,
  isSide,
  movedView,
  type Placement,
  type ViewDrop,
  type ViewSide,
} from "./placement.internal";

export type ViewHover<Id extends string> = {
  readonly over: Id | ViewSide;
  readonly drop: ViewDrop;
};

export const sideName = (side: ViewSide) =>
  side === "primary" ? "primary side bar" : "secondary side bar";

const collide: CollisionDetection = (args) => {
  const within = pointerWithin(args);
  return within.length ? within : rectIntersection(args);
};

const sameHover = <Id extends string>(
  a: ViewHover<Id> | null,
  b: ViewHover<Id> | null,
) =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.over === b.over &&
    a.drop.side === b.drop.side &&
    a.drop.index === b.drop.index &&
    a.drop.after === b.drop.after);

type Moved = Pick<DragMoveEvent, "active" | "over">;

export type ViewDragOptions<Id extends string> = {
  readonly ids: readonly Id[];
  readonly placement: Placement<Id>;
  readonly lone: readonly Id[] | null;
  readonly titleOf: (id: Id) => string;
  readonly move: (id: Id, side: ViewSide, index: number) => void;
  readonly reveal: (side: ViewSide) => void;
};

type Reader<Id extends string> = {
  readonly lone: readonly Id[] | null;
  readonly isId: (value: unknown) => value is Id;
  readonly nameOf: (id: UniqueIdentifier) => string;
};

const targetOf = <Id extends string>(
  { isId }: Reader<Id>,
  over: Over | null,
): Id | ViewSide | null => {
  const side: unknown = over?.data.current?.side;
  if (isSide(side)) return side;
  return over && isId(over.id) ? over.id : null;
};

const hoverOf = <Id extends string>(
  placement: Placement<Id>,
  reader: Reader<Id>,
  event: Moved,
): ViewHover<Id> | null => {
  const { over } = event;
  const id = event.active.id;
  const target = targetOf(reader, over);
  if (!over || !target || !reader.isId(id)) return null;

  const box = event.active.rect.current.translated;
  const below = box
    ? box.top + box.height / 2 > over.rect.top + over.rect.height / 2
    : false;
  const drop = dropAt(placement, id, target, below, reader.lone);
  return drop && movedView(placement, id, drop.side, drop.index) !== placement
    ? { over: target, drop }
    : null;
};

const announcementsFor = <Id extends string>(
  placement: Placement<Id>,
  reader: Reader<Id>,
): Announcements => ({
  onDragStart: ({ active }) => `Picked up ${reader.nameOf(active.id)}.`,
  onDragOver: ({ active, over }) => {
    const name = reader.nameOf(active.id);
    const target = targetOf(reader, over);
    if (!target) return `${name} is not over a side bar.`;
    return isSide(target)
      ? `${name} is over the ${sideName(target)}.`
      : `${name} is over ${reader.nameOf(target)}.`;
  },
  onDragEnd: (event) => {
    const name = reader.nameOf(event.active.id);
    const drop = hoverOf(placement, reader, event)?.drop;
    return drop
      ? `Moved ${name} to the ${sideName(drop.side)}.`
      : `${name} stays where it was.`;
  },
  onDragCancel: ({ active }) =>
    `Cancelled. ${reader.nameOf(active.id)} stays where it was.`,
});

export function useViewDrag<Id extends string>({
  ids,
  placement,
  lone,
  titleOf,
  move,
  reveal,
}: ViewDragOptions<Id>) {
  const [active, setActive] = useState<Id | null>(null);
  const [hover, setHover] = useState<ViewHover<Id> | null>(null);
  const sensors = useDragSensors();

  const isId = (value: unknown): value is Id => ids.some((id) => id === value);
  const reader: Reader<Id> = {
    lone,
    isId,
    nameOf: (id) => (isId(id) ? titleOf(id) : String(id)),
  };
  const reset = () => {
    setActive(null);
    setHover(null);
  };

  const onDragEnd = (event: DragMoveEvent) => {
    const drop = hoverOf(placement, reader, event)?.drop;
    const id = event.active.id;
    reset();
    if (!drop || !isId(id)) return;
    move(id, drop.side, drop.index);
    reveal(drop.side);
  };

  return {
    active,
    hover,
    context: {
      sensors,
      collisionDetection: collide,
      accessibility: {
        announcements: announcementsFor(placement, reader),
        screenReaderInstructions: {
          draggable:
            "To pick up a view, press space. Arrow keys move it between and within side bars; space drops and escape cancels.",
        },
      },
      onDragStart: ({ active }: Pick<DragMoveEvent, "active">) =>
        setActive(isId(active.id) ? active.id : null),
      onDragMove: (event: DragMoveEvent) => {
        const next = hoverOf(placement, reader, event);
        setHover((current) => (sameHover(current, next) ? current : next));
      },
      onDragEnd,
      onDragCancel: reset,
    },
  } as const;
}
