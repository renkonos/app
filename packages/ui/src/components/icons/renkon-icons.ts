import { createLucideIcon } from "lucide-react";

/**
 * The icons for the things RenkonOS has a word for. They share Lucide's 24
 * grid, line weight and props, so they mix with its icons for plain actions.
 *
 * Each has exactly one solid dot, the seed: the fact that the thing holds. It
 * takes `--icon-seed`, which the active navigation item sets to the maple seal.
 */
type IconNode = Parameters<typeof createLucideIcon>[1];

const seed = (cx: number, cy: number): IconNode[number] => [
  "circle",
  {
    cx,
    cy,
    r: 1.75,
    fill: "currentColor",
    stroke: "none",
    className: "icon-seed",
    key: "seed",
  },
];
const line = (d: string): IconNode[number] => ["path", { d, key: d }];
const ring = (cx: number, cy: number, r: number): IconNode[number] => [
  "circle",
  { cx, cy, r, key: `${cx}-${cy}-${r}` },
];

/** A room of four and a half mats: the whole plan at once. */
export const OverviewIcon = createLucideIcon("renkon-overview", [
  ["rect", { x: 3, y: 3, width: 18, height: 18, rx: 2, key: "room" }],
  line("M15 3v12M21 15H9M9 21V9M3 9h12"),
  seed(12, 12),
]);

/** An answer that ends in its source. */
export const ChatIcon = createLucideIcon("renkon-chat", [
  line(
    "M12 3.5a8.5 8.5 0 1 1-4.1 15.95L3.5 20.5l1.05-4.4A8.5 8.5 0 0 1 12 3.5Z",
  ),
  line("M8 12h3.5"),
  seed(15.5, 12),
]);

/** A stab-bound book, stitched at the spine. */
export const SourcesIcon = createLucideIcon("renkon-sources", [
  ["rect", { x: 4, y: 3, width: 16, height: 18, rx: 1.5, key: "book" }],
  line("M9 3v18M4 7.5h5M4 12h5M4 16.5h5"),
  seed(14.5, 8),
]);

/** One sheet, with the passage that an answer cites. */
export const DocumentIcon = createLucideIcon("renkon-document", [
  line(
    "M14 3H6.5A1.5 1.5 0 0 0 5 4.5v15A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V8Z",
  ),
  line("M14 3v5h5M12.5 13H15.5M9 17h6.5"),
  seed(9.25, 13),
]);

/** Three channels of the root, one of them filled. */
export const EntitiesIcon = createLucideIcon("renkon-entities", [
  ring(12, 7.25, 4.25),
  ring(6.75, 16.5, 4.25),
  ring(17.25, 16.5, 4.25),
  seed(12, 7.25),
]);

/** Runners that leave one node for three others. */
export const GraphIcon = createLucideIcon("renkon-graph", [
  ring(5.25, 6.25, 2.25),
  ring(19, 8, 2.25),
  ring(10, 19.25, 2.25),
  line(
    "M7.5 6.5c2.5.3 4 2 4.5 5.5M16.8 8.7c-2.3.7-4 1.7-4.8 3.3M10.6 17c-.4-2 .1-3.7 1.4-5",
  ),
  seed(12, 12),
]);

/** Two holes and what joins them. */
export const RelationIcon = createLucideIcon("renkon-relation", [
  ring(6.25, 17.75, 3.5),
  ring(17.75, 6.25, 3.5),
  line("m8.75 15.25 6.5-6.5"),
  seed(12, 12),
]);

/** Two entities that prove to be one. */
export const MergeIcon = createLucideIcon("renkon-merge", [
  ring(8.75, 12, 6.5),
  ring(15.25, 12, 6.5),
  seed(12, 12),
]);

/** A root cut into slices. */
export const ChunkIcon = createLucideIcon("renkon-chunk", [
  ["ellipse", { cx: 7, cy: 12, rx: 3.5, ry: 7.5, key: "face" }],
  line(
    "M11.5 4.7c1.8.6 3 3.6 3 7.3s-1.2 6.7-3 7.3M16.5 4.7c1.8.6 3 3.6 3 7.3s-1.2 6.7-3 7.3",
  ),
  seed(7, 12),
]);

/** A place in a space: the corner of three axes, and one point. */
export const EmbeddingIcon = createLucideIcon("renkon-embedding", [
  line("M9 3v12h12M9 15l-5.5 5.5"),
  line("M15.5 11.5V15"),
  seed(15.5, 8.25),
]);

/** A balance with the answer in one pan. */
export const EvalsIcon = createLucideIcon("renkon-evals", [
  line("M12 3v18M8.5 21h7M5.5 5.5h13M5.5 5.5v2M18.5 5.5v8"),
  line("M2 13.5h7a3.5 3.5 0 0 1-7 0ZM15 13.5h7a3.5 3.5 0 0 1-7 0Z"),
  seed(5.5, 10.75),
]);

/** One voice, heard on both sides. */
export const PodcastIcon = createLucideIcon("renkon-podcast", [
  line(
    "M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.3 5.3a9.5 9.5 0 0 0 0 13.4M18.7 5.3a9.5 9.5 0 0 1 0 13.4",
  ),
  seed(12, 12),
]);

/** The rods and beads of a soroban. */
export const SettingsIcon = createLucideIcon("renkon-settings", [
  line("M5 3v9.5M5 17.5V21M12 3v2.5M12 10.5V21M19 3v11M19 17v4"),
  ring(5, 15, 2.5),
  ring(12, 8, 2.5),
  seed(19, 15.5),
]);

/** An open brush circle, before the answer closes it. */
export const ThoughtIcon = createLucideIcon("renkon-thought", [
  line("M16.5 4.7A8.5 8.5 0 1 0 20.3 10"),
  seed(12, 12),
]);

/**
 * The mark's cut for small sizes: fewer, wider gaps, at the icon line weight.
 * `RenkonLogo` is the mark from 28px up.
 */
export const RenkonMarkIcon = createLucideIcon("renkon-mark", [
  ring(12, 12, 10.5),
  ring(12, 12, 1.9),
  ring(12, 5.9, 1.9),
  ring(17.28, 8.95, 1.9),
  ring(17.28, 15.05, 1.9),
  ring(12, 18.1, 1.9),
  ring(6.72, 15.05, 1.9),
  ring(6.72, 8.95, 1.9),
]);
