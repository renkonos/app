/**
 * Agents around one memory, drawn as the renkon mark. A relay plays in three
 * beats: one agent writes a note over MCP, the memory keeps it (a hole in the
 * renkon fills with the seal), then another agent asks and gets an answer that
 * cites the note. Advances while watched, stops once the visitor picks a relay,
 * and opens fully drawn so the server render and reduced motion read complete.
 */
import tw from "@styled-cva/react";
import { LayoutDashboard } from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  RELAYS,
  type Relay,
  STATIONS,
  type Station,
  type StationId,
} from "../content/landing";
import { prefersStill, useVisible } from "../lib/motion";
import { AgentLogo, type AgentLogoId } from "./agent-logos";

const RowButton = tw.button(
  [
    "flex min-h-12 w-full items-center gap-3 border-l py-3 pr-2 pl-4",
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

const Spoke = tw.line("transition-colors duration-500", {
  variants: { $live: { true: "text-foreground/80", false: "text-border" } },
});

const NoteHole = tw.circle("transition-[fill,color] duration-700", {
  variants: {
    $note: { fresh: "text-maple-seal", kept: "text-foreground/45", empty: "" },
  },
});

const CENTER = { x: 200, y: 125 } as const;
const RING_R = 36;
const HOLE_ORBIT = 20;
const HOLE_R = 5.5;
const HOLES = 6;
const LAST_BEAT = 2;
const BEAT_MS = 1800;
const HOLD_MS = 5200;

type Segment = {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
};

type PacketStyle = CSSProperties & {
  "--dx": string;
  "--dy": string;
};

type Playback = {
  rootRef: RefObject<HTMLDivElement | null>;
  index: number;
  beat: number;
  select: (index: number) => void;
};

type StationMarkProps = {
  id: StationId;
  className: string;
};

type StationChipProps = {
  station: Station;
  role: "writes" | "reads" | null;
};

type FigureProps = {
  relay: Relay;
  index: number;
  beat: number;
};

type TranscriptProps = {
  relay: Relay;
  beat: number;
};

type RelayListProps = {
  index: number;
  select: (index: number) => void;
};

type RowProps = {
  shown: boolean;
  label: string;
  children: ReactNode;
};

const LOGOS: Record<Exclude<StationId, "dashboard">, AgentLogoId> = {
  "claude-code": "claude-code",
  codex: "codex",
  "claude-desktop": "claude",
  antigravity: "antigravity",
};

const stationOf = (id: StationId): Station =>
  STATIONS.find((station) => station.id === id) ?? STATIONS[0];

/** The spoke from a station to the ring, trimmed clear of both ends. */
const spoke = ({ x, y }: Station): Segment => {
  const dx = CENTER.x - x;
  const dy = CENTER.y - y;
  const length = Math.hypot(dx, dy);
  const ux = dx / length;
  const uy = dy / length;
  return {
    x1: x + ux * 20,
    y1: y + uy * 20,
    x2: CENTER.x - ux * (RING_R + 6),
    y2: CENTER.y - uy * (RING_R + 6),
  };
};

const holeAt = (i: number) => {
  const angle = ((-90 + i * (360 / HOLES)) * Math.PI) / 180;
  return {
    cx: CENTER.x + Math.cos(angle) * HOLE_ORBIT,
    cy: CENTER.y + Math.sin(angle) * HOLE_ORBIT,
  };
};

const percent = (value: number, of: number): string => `${(value / of) * 100}%`;

/** Beats through a relay, then holds and moves on while it is watched. */
const usePlayback = (count: number): Playback => {
  const rootRef = useRef<HTMLDivElement>(null);
  const visible = useVisible(rootRef);
  const [index, setIndex] = useState(0);
  const [beat, setBeat] = useState(LAST_BEAT);
  const [auto, setAuto] = useState(true);
  const [started, setStarted] = useState(false);

  // First sight replays the opening relay from its first beat.
  useEffect(() => {
    if (!visible || started || prefersStill()) return;
    setStarted(true);
    setBeat(0);
  }, [visible, started]);

  useEffect(() => {
    if (!visible || prefersStill()) return;
    if (beat < LAST_BEAT) {
      const id = setTimeout(() => setBeat((b) => b + 1), BEAT_MS);
      return () => clearTimeout(id);
    }
    if (!auto) return;
    const id = setTimeout(() => {
      setIndex((i) => (i + 1) % count);
      setBeat(0);
    }, HOLD_MS);
    return () => clearTimeout(id);
  }, [beat, visible, auto, count]);

  const select = (next: number) => {
    setAuto(false);
    setStarted(true);
    setIndex(next);
    setBeat(prefersStill() ? LAST_BEAT : 0);
  };

  return { rootRef, index, beat, select };
};

const StationMark = ({ id, className }: StationMarkProps) =>
  id === "dashboard" ? (
    <LayoutDashboard aria-hidden="true" className={className} />
  ) : (
    <AgentLogo id={LOGOS[id]} className={className} />
  );

const StationChip = ({ station, role }: StationChipProps) => (
  <div
    className="absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-1"
    style={{
      left: percent(station.x, 400),
      top: percent(station.y, 250),
    }}
  >
    <span
      data-active={role !== null}
      className="flex items-center gap-2 rounded-full border border-border bg-card px-2 py-1.5 text-muted-foreground transition-colors duration-500 data-[active=true]:border-foreground/70 data-[active=true]:text-foreground sm:px-3"
    >
      <StationMark id={station.id} className="size-3.5 shrink-0" />
      <span className="hidden text-xs whitespace-nowrap sm:inline">
        {station.name}
      </span>
    </span>
    <span
      data-shown={role !== null}
      className="h-3 font-mono text-[10px] tracking-[0.14em] text-muted-foreground uppercase transition-opacity duration-500 data-[shown=false]:opacity-0"
    >
      {role ?? "idle"}
    </span>
  </div>
);

type Role = StationChipProps["role"];

type Trip = {
  x: number;
  y: number;
  dx: number;
  dy: number;
};

type BeatProps = {
  relay: Relay;
  beat: number;
};

type MemoryMarkProps = {
  index: number;
  beat: number;
};

const roleOf = (id: StationId, relay: Relay, beat: number): Role =>
  id === relay.writer && beat <= 1
    ? "writes"
    : id === relay.reader && beat === LAST_BEAT
      ? "reads"
      : null;

/** A write travels in along the writer's spoke; a read travels back out. */
const tripOf = (relay: Relay, beat: number): Trip | null => {
  if (beat === 0) {
    const s = spoke(stationOf(relay.writer));
    return { x: s.x1, y: s.y1, dx: s.x2 - s.x1, dy: s.y2 - s.y1 };
  }
  if (beat === LAST_BEAT) {
    const s = spoke(stationOf(relay.reader));
    return { x: s.x2, y: s.y2, dx: s.x1 - s.x2, dy: s.y1 - s.y2 };
  }
  return null;
};

const Spokes = ({ relay, beat }: BeatProps) => (
  <g stroke="currentColor">
    {STATIONS.map((station) => {
      const live = roleOf(station.id, relay, beat) !== null;
      return (
        <Spoke
          key={station.id}
          {...spoke(station)}
          strokeWidth={live ? 1.25 : 1}
          strokeDasharray={live ? undefined : "2 4"}
          $live={live}
        />
      );
    })}
  </g>
);

/** The renkon: one hole fills per note kept, the newest in the seal. */
const MemoryMark = ({ index, beat }: MemoryMarkProps) => (
  <g className="text-foreground" fill="none" stroke="currentColor">
    <circle cx={CENTER.x} cy={CENTER.y} r={RING_R} strokeWidth={1.25} />
    <circle
      cx={CENTER.x}
      cy={CENTER.y}
      r={RING_R + 9}
      strokeWidth={0.75}
      strokeDasharray="1 5"
      className="renkon-orbit text-muted-foreground"
    />
    <circle cx={CENTER.x} cy={CENTER.y} r={HOLE_R - 1} strokeWidth={1} />
    {Array.from({ length: HOLES }, (_, i) => {
      const fresh = i === index && beat >= 1;
      const kept = i < index || fresh;
      return (
        <NoteHole
          // biome-ignore lint/suspicious/noArrayIndexKey: holes are fixed positions.
          key={i}
          {...holeAt(i)}
          r={HOLE_R}
          strokeWidth={1}
          fill={kept ? "currentColor" : "none"}
          $note={fresh ? "fresh" : kept ? "kept" : "empty"}
        />
      );
    })}
    <text
      x={CENTER.x}
      y={CENTER.y - RING_R - 17}
      textAnchor="middle"
      stroke="none"
      fill="currentColor"
      className="font-mono text-[10px] tracking-[0.14em] text-muted-foreground uppercase"
    >
      one memory
    </text>
  </g>
);

const Packet = ({ relay, beat }: BeatProps) => {
  const trip = tripOf(relay, beat);
  if (!trip) return null;
  const style: PacketStyle = { "--dx": `${trip.dx}px`, "--dy": `${trip.dy}px` };
  return (
    <circle
      cx={trip.x}
      cy={trip.y}
      r={3}
      style={style}
      className="relay-packet fill-foreground"
    />
  );
};

const Figure = ({ relay, index, beat }: FigureProps) => (
  <div className="relative aspect-[8/5] w-full">
    <svg
      viewBox="0 0 400 250"
      aria-hidden="true"
      className="absolute inset-0 size-full overflow-visible"
    >
      <Spokes relay={relay} beat={beat} />
      <MemoryMark index={index} beat={beat} />
      <Packet key={`${relay.id}-${beat}`} relay={relay} beat={beat} />
    </svg>
    {STATIONS.map((station) => (
      <StationChip
        key={station.id}
        station={station}
        role={roleOf(station.id, relay, beat)}
      />
    ))}
  </div>
);

const Row = ({ shown, label, children }: RowProps) => (
  <div
    data-shown={shown}
    className="grid grid-cols-[4.5rem_1fr] items-baseline gap-3 transition-opacity duration-500 ease-out data-[shown=false]:opacity-0 motion-reduce:transition-none"
  >
    <dt className="font-mono text-[11px] text-muted-foreground">{label}</dt>
    <dd className="min-w-0">{children}</dd>
  </div>
);

const Transcript = ({ relay, beat }: TranscriptProps) => {
  const writer = stationOf(relay.writer);
  const reader = stationOf(relay.reader);
  return (
    <dl className="flex flex-col gap-3 px-5 py-4">
      <Row shown label="write">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-foreground">
          <StationMark id={writer.id} className="size-3.5" />
          {writer.name}
          <span className="font-mono text-xs text-muted-foreground">
            memory_remember
          </span>
        </p>
        <p className="mt-1.5 border-l-2 border-border pl-3 text-sm leading-relaxed text-muted-foreground">
          {relay.note}
        </p>
      </Row>
      <Row shown={beat >= LAST_BEAT} label="ask">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-foreground">
          <StationMark id={reader.id} className="size-3.5" />
          {reader.name}
          <span className="text-muted-foreground">“{relay.question}”</span>
        </p>
      </Row>
      <Row shown={beat >= LAST_BEAT} label="answer">
        <p className="font-display text-lg leading-snug text-foreground">
          {relay.answer}
          <sup className="ml-1 font-mono text-[11px] text-muted-foreground">
            [1]
          </sup>
        </p>
        <p className="mt-1.5 font-mono text-[11px] text-muted-foreground">
          [1] {relay.source} · passage 1
        </p>
      </Row>
    </dl>
  );
};

const RelayList = ({ index, select }: RelayListProps) => (
  <ol className="flex flex-col">
    {RELAYS.map((relay, i) => {
      const writer = stationOf(relay.writer);
      const reader = stationOf(relay.reader);
      return (
        <li key={relay.id}>
          <RowButton
            type="button"
            onClick={() => select(i)}
            aria-pressed={i === index}
            $active={i === index}
          >
            <span className="font-mono text-[11px] tabular-nums">0{i + 1}</span>
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <StationMark id={writer.id} className="size-3.5" />
              {writer.name}
              <span aria-hidden="true" className="text-muted-foreground">
                →
              </span>
              <span className="sr-only">writes, then</span>
              <StationMark id={reader.id} className="size-3.5" />
              {reader.name}
            </span>
          </RowButton>
        </li>
      );
    })}
  </ol>
);

export const SharedMemory = () => {
  const { rootRef, index, beat, select } = usePlayback(RELAYS.length);
  const relay = RELAYS[index] ?? RELAYS[0];

  return (
    <div
      ref={rootRef}
      className="grid items-start gap-10 lg:grid-cols-12 lg:gap-14"
    >
      <div className="flex min-w-0 flex-col gap-8 lg:col-span-5">
        <div className="flex flex-col gap-4">
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
            Shared memory
          </p>
          <h2 className="font-display text-3xl leading-tight font-medium tracking-tight text-balance sm:text-4xl">
            One agent learns it. Every agent knows it.
          </h2>
          <p className="max-w-md text-base leading-relaxed text-muted-foreground">
            Agents write to the memory too. A note Claude Code saves over MCP is
            in the dashboard's next answer, and in Codex's the day after, cited
            like any document your team wrote.
          </p>
        </div>
        <RelayList index={index} select={select} />
      </div>
      <figure className="flex min-w-0 flex-col divide-y divide-border/60 overflow-hidden rounded-lg border border-border/70 bg-card lg:col-span-7">
        <div className="px-4 pt-6 pb-2 sm:px-8">
          <Figure relay={relay} index={index} beat={beat} />
        </div>
        <Transcript relay={relay} beat={beat} />
        <figcaption className="sr-only">
          {stationOf(relay.writer).name} saves a note to the shared memory;{" "}
          {stationOf(relay.reader).name} later asks a question and gets an
          answer that cites it.
        </figcaption>
      </figure>
    </div>
  );
};
