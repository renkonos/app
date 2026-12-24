/**
 * One monoline diagram per document-journey step, drawn on a 400×250 canvas
 * meant to show near natural size: labels land at the site's 11px mono and
 * strokes stay hairline at any width. Ink tokens only; maple seal marks the
 * single point of emphasis (the asOf cut). While `inked`, the figure replays
 * its story: strokes draw, marks fade up in order, dashed connectors flow.
 */
import tw from "@styled-cva/react";
import type { ReactNode } from "react";
import type { JourneyStepId } from "../content/landing";
import { ink } from "../lib/motion";

/** The journey's five steps, plus the timeline the Time section shows. */
type FigureId = JourneyStepId | "owner";

type JourneyFigureProps = {
  step: FigureId;
  label: string;
  inked: boolean;
};

type LabelProps = {
  x: number;
  y: number;
  children: ReactNode;
  anchor?: "start" | "middle" | "end";
  tone?: "ink" | "muted" | "seal";
};

type Point = {
  x: number;
  y: number;
};

type SourceKind = "doc" | "web" | "repo";

type Source = {
  y: number;
  kind: SourceKind;
  name: string;
};

type GraphNode = Point & {
  name: string;
  muted?: boolean;
  dx: number;
  dy: number;
  anchor: "start" | "middle" | "end";
};

type SpanData = {
  y: number;
  from: number;
  to: number;
  label: string;
};

type SpanProps = SpanData & {
  step: number;
  open?: boolean;
};

type AsOfCut = Point & {
  date: string;
  answer: string;
};

type Timeline = {
  subject: string;
  past: SpanData;
  current: SpanData;
  asOf: AsOfCut;
};

type VectorCell = {
  x: number;
  weight: number;
};

type Chip = {
  x: number;
  width: number;
  word: string;
};

const TONES = {
  ink: "text-foreground",
  muted: "text-muted-foreground",
  seal: "text-maple-seal",
} as const;

const LabelText = tw.text("font-mono text-[10.5px]", {
  variants: { $tone: TONES },
});

const StationDot = tw.circle("", {
  variants: {
    $muted: { true: "text-muted-foreground", false: "text-foreground" },
  },
  defaultVariants: { $muted: false },
});

const Label = ({
  x,
  y,
  children,
  anchor = "start",
  tone = "ink",
}: LabelProps) => (
  <LabelText
    x={x}
    y={y}
    textAnchor={anchor}
    stroke="none"
    fill="currentColor"
    $tone={tone}
  >
    {children}
  </LabelText>
);

/* Glyphs: 12×14 marks for a source's kind. */

const DocGlyph = ({ x, y }: Point) => (
  <path d={`M${x} ${y} h8 l4 4 v10 h-12 z M${x + 8} ${y} v4 h4`} />
);

const WebGlyph = ({ x, y }: Point) => (
  <g>
    <circle cx={x + 6} cy={y + 7} r={6} />
    <ellipse cx={x + 6} cy={y + 7} rx={2.5} ry={6} />
    <path d={`M${x} ${y + 7} h12`} />
  </g>
);

const RepoGlyph = ({ x, y }: Point) => (
  <g>
    <circle cx={x + 3} cy={y + 2} r={2} />
    <circle cx={x + 3} cy={y + 12} r={2} />
    <circle cx={x + 10} cy={y + 5} r={2} />
    <path
      d={`M${x + 3} ${y + 4} V ${y + 10} M${x + 10} ${y + 7} C ${x + 10} ${y + 10}, ${x + 3} ${y + 8}, ${x + 3} ${y + 10}`}
    />
  </g>
);

const GLYPHS: Record<SourceKind, (point: Point) => ReactNode> = {
  doc: DocGlyph,
  web: WebGlyph,
  repo: RepoGlyph,
};

/* 01 Ingest: four kinds of source flow into one workspace. */

const SOURCES: readonly Source[] = [
  { y: 24, kind: "doc", name: "incident-review.md" },
  { y: 80, kind: "doc", name: "product-sync.pdf" },
  { y: 136, kind: "web", name: "status.acme.com" },
  { y: 192, kind: "repo", name: "acme/mobile" },
];

const INBOX: Point = { x: 262, y: 125 };
const ROW_LENGTHS = [76, 64, 70, 52] as const;

const Ingest = () => (
  <>
    {SOURCES.map(({ y, kind, name }) => {
      const Glyph = GLYPHS[kind];
      return (
        <g key={name}>
          <rect
            x={12}
            y={y}
            width={160}
            height={34}
            rx={4}
            className="text-border"
          />
          <g className="text-muted-foreground">
            <Glyph x={24} y={y + 10} />
          </g>
          <Label x={46} y={y + 21}>
            {name}
          </Label>
          <path
            d={`M172 ${y + 17} C 222 ${y + 17}, 222 ${INBOX.y}, ${INBOX.x} ${INBOX.y}`}
            strokeDasharray="2 4"
            className="ink-flow text-muted-foreground"
          />
        </g>
      );
    })}
    <rect
      x={262}
      y={52}
      width={126}
      height={146}
      rx={4}
      className="text-foreground"
      fill="var(--card)"
    />
    <Label x={276} y={74} tone="muted">
      workspace
    </Label>
    <path d="M262 86 H 388" className="text-border" />
    <g className="text-muted-foreground">
      {SOURCES.map(({ kind, name }, i) => {
        const Glyph = GLYPHS[kind];
        const rowY = 98 + i * 24;
        return (
          <g key={`row-${name}`} className="ink-fade" style={ink(2 + i * 2)}>
            <Glyph x={276} y={rowY} />
            <path
              d={`M298 ${rowY + 7} h ${ROW_LENGTHS[i] ?? 60}`}
              opacity={0.6}
            />
          </g>
        );
      })}
    </g>
  </>
);

/* 02 Index: one passage, embedded for meaning and indexed for keywords. */

const PASSAGE_ROWS = [40, 72, 104, 136, 168, 200] as const;
const CITED_ROW = 104;

const VECTOR_WEIGHTS = [
  0.9, 0.3, 0.6, 0.15, 0.75, 0.4, 0.95, 0.25, 0.55, 0.8, 0.2, 0.65,
] as const;

const VECTOR_CELLS: readonly VectorCell[] = VECTOR_WEIGHTS.map((weight, i) => ({
  x: 176 + i * 17,
  weight,
}));

const KEYWORDS: readonly Chip[] = [
  { x: 176, width: 62, word: "outage" },
  { x: 244, width: 48, word: "acme" },
  { x: 298, width: 70, word: "rollback" },
];

const Index = () => (
  <>
    <rect
      x={12}
      y={16}
      width={118}
      height={212}
      rx={4}
      className="text-border"
    />
    <rect
      x={18}
      y={CITED_ROW - 8}
      width={106}
      height={26}
      rx={2}
      stroke="none"
      fill="currentColor"
      className="ink-fade text-foreground/10"
    />
    <g className="text-muted-foreground">
      {PASSAGE_ROWS.map((y) => (
        <g key={y} opacity={y === CITED_ROW ? 1 : 0.55}>
          <path d={`M26 ${y} H 116`} />
          <path d={`M26 ${y + 9} H ${y === CITED_ROW ? 108 : 92}`} />
        </g>
      ))}
    </g>
    <Label x={12} y={244} tone="muted">
      passage 3 of 9
    </Label>
    <path
      d={`M130 ${CITED_ROW + 4} C 152 ${CITED_ROW + 4}, 152 80, 172 80 M130 ${CITED_ROW + 4} C 152 ${CITED_ROW + 4}, 152 170, 172 170`}
      strokeDasharray="2 4"
      className="ink-flow text-muted-foreground"
    />
    <Label x={176} y={56} tone="muted">
      meaning · vector
    </Label>
    <g className="text-foreground" stroke="none" fill="currentColor">
      {VECTOR_CELLS.map(({ x, weight }, i) => (
        <rect
          key={x}
          className="ink-fade"
          style={ink(2 + i * 0.5)}
          x={x}
          y={68}
          width={13}
          height={24}
          rx={1.5}
          opacity={weight}
        />
      ))}
    </g>
    <Label x={176} y={146} tone="muted">
      keywords · bm25
    </Label>
    {KEYWORDS.map(({ x, width, word }, i) => (
      <g key={word} className="ink-fade" style={ink(7 + i * 1.5)}>
        <rect
          x={x}
          y={158}
          width={width}
          height={24}
          rx={4}
          className="text-border"
        />
        <Label x={x + width / 2} y={174} anchor="middle">
          {word}
        </Label>
      </g>
    ))}
  </>
);

/* 03 Link: the outage in the graph, its link tied to the cited passage. */

const OUTAGE: Point = { x: 128, y: 128 };
const ACME: Point = { x: 270, y: 76 };

const NEIGHBOURS: readonly GraphNode[] = [
  {
    x: ACME.x,
    y: ACME.y,
    name: "Acme Logistics",
    dx: 12,
    dy: 4,
    anchor: "start",
  },
  { x: 292, y: 140, name: "Fernhill", dx: 12, dy: 4, anchor: "start" },
  { x: 262, y: 204, name: "Birchwood Health", dx: 12, dy: 4, anchor: "start" },
  {
    x: 48,
    y: 200,
    name: "Checkout",
    dx: 0,
    dy: 26,
    anchor: "middle",
    muted: true,
  },
];

const EDGE_MID: Point = {
  x: (OUTAGE.x + ACME.x) / 2,
  y: (OUTAGE.y + ACME.y) / 2,
};

const Link = () => (
  <>
    <g className="text-border">
      {NEIGHBOURS.slice(1).map((node, i) => (
        <path
          key={node.name}
          d={`M${OUTAGE.x} ${OUTAGE.y} L ${node.x} ${node.y}`}
          pathLength={1}
          className="ink-draw"
          style={ink(3 + i)}
        />
      ))}
    </g>
    <path
      d={`M${OUTAGE.x} ${OUTAGE.y} L ${ACME.x} ${ACME.y}`}
      pathLength={1}
      className="ink-draw text-foreground"
    />
    <g className="ink-fade" style={ink(4)}>
      <Label x={EDGE_MID.x + 6} y={EDGE_MID.y + 22} tone="muted">
        affected
      </Label>
    </g>
    <path
      d={`M${EDGE_MID.x} 42 V ${EDGE_MID.y}`}
      strokeDasharray="2 4"
      className="ink-flow text-muted-foreground"
    />
    <g className="ink-fade" style={ink(2)}>
      <rect
        x={EDGE_MID.x - 84}
        y={14}
        width={168}
        height={28}
        rx={4}
        className="text-border"
        fill="var(--card)"
      />
      <Label x={EDGE_MID.x} y={32} anchor="middle" tone="muted">
        Incident review · ¶ 3/9
      </Label>
    </g>
    <circle
      cx={OUTAGE.x}
      cy={OUTAGE.y}
      r={8}
      fill="currentColor"
      className="text-foreground"
    />
    <Label x={OUTAGE.x - 16} y={OUTAGE.y + 4} anchor="end">
      Outage
    </Label>
    <Label x={OUTAGE.x - 16} y={OUTAGE.y + 18} anchor="end" tone="muted">
      Mar 14
    </Label>
    {NEIGHBOURS.map((node) => (
      <g key={`node-${node.name}`}>
        <StationDot
          cx={node.x}
          cy={node.y}
          r={6}
          $muted={node.muted}
          fill="var(--card)"
        />
        <Label
          x={node.x + node.dx}
          y={node.y + node.dy}
          anchor={node.anchor}
          tone={node.muted ? "muted" : "ink"}
        >
          {node.name}
        </Label>
      </g>
    ))}
  </>
);

/* 04 Date: validity spans on a timeline, cut by an asOf query. */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun"] as const;
/** The first of a month; add a fraction for a day inside it. */
const monthX = (index: number): number => 40 + index * 64;
const AXIS_Y = 200;

const SpanInk = tw.g("", {
  variants: {
    $open: { true: "text-foreground", false: "text-muted-foreground" },
  },
  defaultVariants: { $open: false },
});

const Span = ({ step, y, from, to, label, open }: SpanProps) => (
  <SpanInk $open={open}>
    <path
      d={`M${from} ${y} H ${to}`}
      strokeWidth={3}
      pathLength={1}
      className="ink-draw"
      style={ink(step)}
    />
    <path d={`M${from} ${y - 6} V ${y + 6}`} />
    {open ? null : <path d={`M${to} ${y - 6} V ${y + 6}`} />}
    <Label x={from} y={y - 14} tone={open ? "ink" : "muted"}>
      {label}
    </Label>
  </SpanInk>
);

/** What blocked the release: the cut lands on a link that has since ended. */
const BLOCKER: Timeline = {
  subject: "mobile 3.2 · status",
  past: {
    y: 96,
    from: monthX(0.5),
    to: monthX(3.25),
    label: "blocked by SDK-482",
  },
  current: { y: 164, from: monthX(3.25), to: 388, label: "release candidate" },
  asOf: { x: monthX(2.63), y: 96, date: "2026-03-20", answer: "SDK-482" },
};

/** Who owned billing: the cut lands on the link that still holds. */
const OWNER: Timeline = {
  subject: "billing · owner",
  past: { y: 96, from: monthX(0), to: monthX(1), label: "Alex" },
  current: { y: 148, from: monthX(1), to: 388, label: "Priya" },
  asOf: { x: monthX(2.5), y: 148, date: "2026-03-15", answer: "Priya" },
};

const TimelineFigure = ({ subject, past, current, asOf }: Timeline) => (
  <>
    <Label x={12} y={28} tone="muted">
      {subject}
    </Label>
    <g className="text-border">
      <path d={`M12 ${AXIS_Y} H 388`} />
      {MONTHS.map((month, i) => (
        <path key={month} d={`M${monthX(i)} ${AXIS_Y - 5} V ${AXIS_Y + 5}`} />
      ))}
    </g>
    {MONTHS.map((month, i) => (
      <Label
        key={month}
        x={monthX(i)}
        y={AXIS_Y + 24}
        anchor="middle"
        tone="muted"
      >
        {month}
      </Label>
    ))}
    <Span step={0} {...past} />
    <Span step={2} {...current} open />
    <g className="text-maple-seal">
      <path
        d={`M${asOf.x} 44 V ${AXIS_Y}`}
        pathLength={1}
        className="ink-draw"
        style={ink(5)}
      />
      <circle
        cx={asOf.x}
        cy={asOf.y}
        r={5}
        fill="currentColor"
        stroke="none"
        className="ink-fade"
        style={ink(10)}
      />
    </g>
    <g className="ink-fade" style={ink(5)}>
      <Label x={asOf.x + 10} y={56} tone="seal">
        asOf {asOf.date}
      </Label>
    </g>
    <g className="ink-fade" style={ink(11)}>
      <Label x={asOf.x + 12} y={asOf.y + 26} tone="seal">
        → {asOf.answer}
      </Label>
    </g>
  </>
);

const Blocker = () => <TimelineFigure {...BLOCKER} />;
const Owner = () => <TimelineFigure {...OWNER} />;

/* 05 Recall: a tool call, the answer, and the passage it cites. */

const Recall = () => (
  <>
    <rect
      x={12}
      y={12}
      width={316}
      height={32}
      rx={4}
      className="text-border"
    />
    <Label x={26} y={32}>
      memory_search
    </Label>
    <Label x={120} y={32} tone="muted">
      "march 14 outage customers"
    </Label>
    <path
      d="M40 44 V 70"
      strokeDasharray="2 4"
      className="ink-flow text-muted-foreground"
    />
    <rect
      x={12}
      y={70}
      width={376}
      height={166}
      rx={4}
      className="text-foreground"
    />
    <g className="ink-fade" style={ink(1)}>
      <Label x={26} y={96}>
        Acme Logistics, Fernhill and Birchwood Health,
      </Label>
    </g>
    <g className="ink-fade" style={ink(3)}>
      <Label x={26} y={114}>
        for 47 minutes until the rollback.
      </Label>
    </g>
    <g className="ink-fade" style={ink(5)}>
      <Label x={248} y={114} tone="muted">
        [1]
      </Label>
    </g>
    <path d="M26 134 H 374" strokeDasharray="2 4" className="text-border" />
    <path
      d="M28 152 V 218"
      strokeWidth={2}
      pathLength={1}
      className="ink-draw text-foreground"
      style={ink(6)}
    />
    <g className="ink-fade" style={ink(7)}>
      <Label x={40} y={164}>
        Incident review — March 14
      </Label>
      <Label x={40} y={182} tone="muted">
        Doc · passage 3 of 9
      </Label>
      <Label x={40} y={210} tone="muted">
        "Checkout errors affected Acme Logistics…"
      </Label>
    </g>
  </>
);

const FIGURES: Record<FigureId, () => ReactNode> = {
  ingest: Ingest,
  index: Index,
  link: Link,
  date: Blocker,
  owner: Owner,
  recall: Recall,
};

export const JourneyFigure = ({ step, label, inked }: JourneyFigureProps) => {
  const Figure = FIGURES[step];
  return (
    <svg
      viewBox="0 0 400 250"
      role="img"
      aria-label={label}
      data-inked={inked}
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      className="monoline h-auto w-full"
    >
      <Figure />
    </svg>
  );
};
