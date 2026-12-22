/**
 * The "shows its work" demo: a question played through each stage of a
 * retrieval (asked, searched three ways, linked in the graph, cited, answered),
 * then on to the next sample question until the visitor picks one. Opens fully
 * drawn, so the server render and reduced motion read complete.
 */
import tw from "@styled-cva/react";
import { FileText } from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  type GraphLink,
  type Passage,
  type SearchArm,
  TRACES,
  type Trace,
} from "../content/landing";
import { prefersStill, useVisible } from "../lib/motion";

const RowButton = tw.button(
  [
    "flex min-h-12 w-full items-baseline gap-3 border-l py-3 pr-2 pl-4",
    "text-left text-sm transition-colors",
  ],
  {
    variants: {
      $active: {
        true: "border-foreground text-foreground",
        false: "border-border text-muted-foreground hover:text-foreground",
      },
    },
  },
);

const LAST_STAGE = 4;
const STEP_MS = 650;
const HOLD_MS = 6000;

type Playback = {
  rootRef: RefObject<HTMLDivElement | null>;
  index: number;
  stage: number;
  select: (index: number) => void;
};

/** Steps through the stages, then holds and moves on while it is watched. */
const usePlayback = (count: number): Playback => {
  const rootRef = useRef<HTMLDivElement>(null);
  const visible = useVisible(rootRef);
  const [index, setIndex] = useState(0);
  const [stage, setStage] = useState(LAST_STAGE);
  const [auto, setAuto] = useState(true);

  useEffect(() => {
    if (!visible || prefersStill()) return;
    if (stage < LAST_STAGE) {
      const id = setTimeout(() => setStage((s) => s + 1), STEP_MS);
      return () => clearTimeout(id);
    }
    if (!auto) return;
    const id = setTimeout(() => {
      setIndex((i) => (i + 1) % count);
      setStage(0);
    }, HOLD_MS);
    return () => clearTimeout(id);
  }, [stage, visible, auto, count]);

  const select = (next: number) => {
    setAuto(false);
    setIndex(next);
    setStage(prefersStill() ? LAST_STAGE : 0);
  };

  return { rootRef, index, stage, select };
};

type ArmRowProps = {
  arm: SearchArm;
  shown: boolean;
};

type LinkGraphProps = {
  link: GraphLink;
  drawn: boolean;
};

type NeighbourSlot = (typeof NEIGHBOUR_SLOTS)[number];

type Hub = {
  x: number;
  y: number;
};

type EndpointProps = {
  hub: Hub;
  name: string;
  filled: boolean;
};

type NeighbourProps = {
  slot: NeighbourSlot;
  hub: Hub;
  name: string;
};

type PassageRowProps = {
  passage: Passage;
};

type TraceCardProps = {
  trace: Trace;
  stage: number;
};

type RetrievalTraceProps = {
  children?: ReactNode;
};

type StepProps = {
  shown: boolean;
  label: string;
  children: ReactNode;
};

const Step = ({ shown, label, children }: StepProps) => (
  <div
    data-shown={shown}
    className="flex flex-col gap-3 px-5 py-4 transition-opacity duration-500 ease-out data-[shown=false]:opacity-0 motion-reduce:transition-none"
  >
    <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
      {label}
    </p>
    {children}
  </div>
);

const ArmRow = ({ arm, shown }: ArmRowProps) => (
  <li className="grid grid-cols-[8.5rem_1fr_2.5rem] items-center gap-3">
    <span className="flex items-baseline gap-2">
      <span className="text-sm text-foreground">{arm.name}</span>
      <span className="font-mono text-[11px] text-muted-foreground">
        {arm.method}
      </span>
    </span>
    <span className="h-1 overflow-hidden rounded-sm bg-muted">
      <span
        className="block h-full rounded-sm bg-foreground/70 transition-[width] duration-700 ease-out motion-reduce:transition-none"
        style={{ width: shown ? `${arm.score * 100}%` : "0%" }}
      />
    </span>
    <span className="text-right font-mono text-[11px] text-muted-foreground tabular-nums">
      {arm.score.toFixed(2)}
    </span>
  </li>
);

/* The link as a small graph: the two ends, the relation drawn between them,
 * and a couple of faint neighbours so it reads as part of a larger map. */
const FROM = { x: 170, y: 70 } as const;
const TO = { x: 430, y: 70 } as const;
const EDGE = "M180 66 Q300 30 420 66";
const NEIGHBOUR_SLOTS = [
  { x: 60, y: 28, labelY: 16, anchor: "start", labelX: 48 },
  { x: 60, y: 112, labelY: 130, anchor: "start", labelX: 48 },
  { x: 540, y: 28, labelY: 16, anchor: "end", labelX: 552 },
  { x: 540, y: 112, labelY: 130, anchor: "end", labelX: 552 },
] as const;

const Neighbour = ({ slot, hub, name }: NeighbourProps) => (
  <g className="text-muted-foreground">
    <line
      x1={hub.x}
      y1={hub.y}
      x2={slot.x}
      y2={slot.y}
      stroke="currentColor"
      strokeDasharray="2 4"
      strokeOpacity={0.6}
    />
    <circle cx={slot.x} cy={slot.y} r={3} fill="currentColor" />
    <text
      x={slot.labelX}
      y={slot.labelY}
      textAnchor={slot.anchor}
      fill="currentColor"
      className="font-mono text-[11px]"
    >
      {name}
    </text>
  </g>
);

const ArrowMarker = () => (
  <defs>
    <marker
      id="trace-arrow"
      viewBox="0 0 8 8"
      refX="7"
      refY="4"
      markerWidth="7"
      markerHeight="7"
      orient="auto-start-reverse"
    >
      <path d="M0 0 L8 4 L0 8 z" fill="currentColor" />
    </marker>
  </defs>
);

/** One end of the link: a ring for the subject, a solid dot for the object. */
const Endpoint = ({ hub, name, filled }: EndpointProps) => (
  <g className="text-foreground">
    <circle
      cx={hub.x}
      cy={hub.y}
      r={7}
      fill={filled ? "currentColor" : "var(--card)"}
      stroke="currentColor"
      strokeWidth={1.25}
    />
    <text
      x={hub.x}
      y={hub.y + 28}
      textAnchor="middle"
      fill="currentColor"
      className="text-[14px]"
    >
      {name}
    </text>
  </g>
);

const LinkGraph = ({ link, drawn }: LinkGraphProps) => {
  const neighbours = [
    ...link.fromNeighbors.slice(0, 2).map((name) => ({ name, hub: FROM })),
    ...link.toNeighbors.slice(0, 2).map((name) => ({ name, hub: TO })),
  ];
  return (
    <svg
      viewBox="0 0 600 140"
      role="img"
      aria-label={`${link.from} ${link.relation} ${link.to}`}
      className="w-full overflow-visible"
    >
      <ArrowMarker />
      {neighbours.map(({ name, hub }, i) => (
        <Neighbour key={name} slot={NEIGHBOUR_SLOTS[i]} hub={hub} name={name} />
      ))}
      <path
        d={EDGE}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.25}
        pathLength={1}
        strokeDasharray="1"
        strokeDashoffset={drawn ? 0 : 1}
        markerEnd="url(#trace-arrow)"
        className="text-foreground/80 transition-[stroke-dashoffset] delay-200 duration-700 ease-out motion-reduce:transition-none"
      />
      <text
        x={300}
        y={36}
        textAnchor="middle"
        fill="currentColor"
        className="font-mono text-[11px] text-muted-foreground"
      >
        {link.relation}
      </text>
      <Endpoint hub={FROM} name={link.from} filled={false} />
      <Endpoint hub={TO} name={link.to} filled />
    </svg>
  );
};

const Cite = () => (
  <sup className="ml-1 font-mono text-[11px] text-muted-foreground">[1]</sup>
);

const PassageRow = ({ passage }: PassageRowProps) => (
  <div className="flex flex-col gap-2.5">
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <span className="flex items-center gap-2 text-sm text-foreground">
        <FileText className="size-3.5 text-muted-foreground" />
        {passage.title}
        <Cite />
      </span>
      <span className="font-mono text-[11px] text-muted-foreground">
        {passage.kind} · {passage.location}
      </span>
    </div>
    <blockquote className="border-l-2 border-border pl-3 text-sm leading-relaxed text-muted-foreground">
      {passage.before}
      <mark className="rounded-sm bg-foreground/10 px-0.5 text-foreground">
        {passage.cited}
      </mark>
      {passage.after}
    </blockquote>
  </div>
);

const TraceCard = ({ trace, stage }: TraceCardProps) => (
  <div className="flex flex-col divide-y divide-border/60 overflow-hidden rounded-lg border border-border/70 bg-card">
    <Step shown label="Question">
      <p className="text-base text-foreground">{trace.question}</p>
    </Step>
    <Step shown={stage >= 1} label="Searched three ways">
      <ul className="flex flex-col gap-2.5">
        {trace.arms.map((arm) => (
          <ArmRow key={arm.method} arm={arm} shown={stage >= 1} />
        ))}
      </ul>
    </Step>
    <Step shown={stage >= 2} label="Linked in the graph">
      <LinkGraph link={trace.link} drawn={stage >= 2} />
    </Step>
    <Step shown={stage >= 3} label="Evidence">
      <PassageRow passage={trace.passage} />
    </Step>
    <Step shown={stage >= 4} label="Answer">
      <p className="font-display text-xl leading-snug text-foreground">
        {trace.answer}
        <Cite />
      </p>
    </Step>
  </div>
);

type QuestionListProps = {
  index: number;
  select: (index: number) => void;
};

const QuestionList = ({ index, select }: QuestionListProps) => (
  <ol className="flex flex-col">
    {TRACES.map((trace, i) => (
      <li key={trace.id}>
        <RowButton
          type="button"
          onClick={() => select(i)}
          aria-pressed={i === index}
          $active={i === index}
        >
          <span className="font-mono text-[11px] tabular-nums">0{i + 1}</span>
          {trace.question}
        </RowButton>
      </li>
    ))}
  </ol>
);

export const RetrievalTrace = ({ children }: RetrievalTraceProps) => {
  const { rootRef, index, stage, select } = usePlayback(TRACES.length);
  const trace = TRACES[index] ?? TRACES[0];

  return (
    <div
      ref={rootRef}
      className="grid items-start gap-10 lg:grid-cols-12 lg:gap-14"
    >
      <div className="flex min-w-0 flex-col gap-8 lg:col-span-5">
        {children}
        <QuestionList index={index} select={select} />
      </div>
      <div className="flex min-w-0 flex-col gap-3 lg:col-span-7">
        <TraceCard trace={trace} stage={stage} />
        <p className="text-xs text-muted-foreground">
          Illustrative trace over a sample team workspace.
        </p>
      </div>
    </div>
  );
};
