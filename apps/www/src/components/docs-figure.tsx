/**
 * One small monoline drawing per docs card, on a 72×48 canvas shown at natural
 * size. Decorative: the card's title says the same. No maple seal here; it
 * marks a recalled fact only.
 */
import type { ReactNode } from "react";
import type { DocSlug } from "../content/docs";

type DocsFigureProps = {
  slug: DocSlug;
};

/** A terminal, ready for the first command. */
const Install = (
  <>
    <rect x={10} y={7} width={52} height={34} rx={3} />
    <path d="M10 15 H62 M18 23 l4 4 l-4 4 M27 31 h11" />
  </>
);

/** Four clients around one memory: the renkon mark. */
const Clients = (
  <>
    <circle cx={36} cy={24} r={10} />
    <circle cx={36} cy={24} r={1.75} />
    {[0, 60, 120, 180, 240, 300].map((angle) => (
      <circle
        key={angle}
        cx={36}
        cy={18}
        r={1.75}
        transform={`rotate(${angle} 36 24)`}
      />
    ))}
    <path d="M13.1 11.7 L27.2 19.3 M58.9 11.7 L44.8 19.3 M13.1 36.3 L27.2 28.7 M58.9 36.3 L44.8 28.7" />
    <circle cx={10} cy={10} r={3.5} />
    <circle cx={62} cy={10} r={3.5} />
    <circle cx={10} cy={38} r={3.5} />
    <circle cx={62} cy={38} r={3.5} />
  </>
);

/** Three parts in place, and an open slot for yours. */
const Extending = (
  <>
    <rect x={18} y={6} width={16} height={16} rx={2} />
    <rect x={38} y={6} width={16} height={16} rx={2} />
    <rect x={18} y={26} width={16} height={16} rx={2} />
    <rect x={38} y={26} width={16} height={16} rx={2} strokeDasharray="2 2.5" />
    <path d="M46 31 v6 M43 34 h6" />
  </>
);

/** Interchangeable layers: swap the model, keep the rest. */
const Models = (
  <path d="M36 7 L58 16 L36 25 L14 16 Z M14 24 L36 33 L58 24 M14 32 L36 41 L58 32" />
);

/** Documents queue for a worker that tries again. */
const Worker = (
  <>
    <path d="M5 16 h7 l4 4 v12 h-11 z M12 16 v4 h4 M21 16 h7 l4 4 v12 h-11 z M28 16 v4 h4" />
    <path d="M59.5 14.5 A11 11 0 1 1 48.5 14.5 M43.6 13.6 L48.5 14.5 L46.8 19.2" />
    <circle cx={54} cy={24} r={2} />
  </>
);

/** One closed box to carry anywhere. */
const Binaries = (
  <path d="M36 5 L53 14.5 V33.5 L36 43 L19 33.5 V14.5 Z M19 14.5 L36 24 L53 14.5 M36 24 V43" />
);

/** Two tracks: the value goes on, the error switches over. */
const Errors = (
  <>
    <path d="M6 16 H59 M22 16 C34 16 32 34 44 34 H66 M66 30 V38" />
    <circle cx={62.5} cy={16} r={3.5} />
  </>
);

const FIGURES: Record<DocSlug, ReactNode> = {
  install: Install,
  "mcp-integration": Clients,
  extending: Extending,
  "agent-models": Models,
  "ingestion-worker": Worker,
  "binary-distributables": Binaries,
  "railway-patterns": Errors,
};

export const DocsFigure = ({ slug }: DocsFigureProps) => (
  <svg
    viewBox="0 0 72 48"
    aria-hidden="true"
    fill="none"
    stroke="currentColor"
    strokeLinecap="round"
    strokeLinejoin="round"
    className="monoline h-12 w-[4.5rem] shrink-0 text-muted-foreground transition-colors group-hover:text-foreground"
  >
    {FIGURES[slug]}
  </svg>
);
