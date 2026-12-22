/**
 * "One Postgres" as a monoline cylinder cut into the three things it holds:
 * documents, vectors and the graph, each labelled with the service it saves
 * you from running. Pick a layer (or hover it) to read what lives there; it
 * steps through them on its own while watched, and holds under reduced motion.
 * The active layer's glyph re-inks itself each time it comes up.
 */
import tw from "@styled-cva/react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  STORE_LAYERS,
  type StoreLayer,
  type StoreLayerId,
} from "../content/landing";
import { ink, prefersStill, useVisible } from "../lib/motion";

const LayerGroup = tw.g("cursor-default transition-colors duration-500", {
  variants: {
    $active: {
      true: "text-foreground",
      false: "text-muted-foreground",
    },
  },
});

const LayerFill = tw.path("transition-opacity duration-500", {
  variants: {
    $active: {
      true: "opacity-[0.07]",
      false: "opacity-0",
    },
  },
});

const LayerButton = tw.button(
  [
    "border-b py-1 font-mono text-[11px] tracking-[0.12em] uppercase",
    "transition-colors",
  ],
  {
    variants: {
      $active: {
        true: "border-foreground text-foreground",
        false: "border-transparent text-muted-foreground hover:text-foreground",
      },
    },
  },
);

const CX = 140;
const RX = 92;
const RY = 15;
const TOP = 34;
const BAND = 46;
const LEFT = CX - RX;
const RIGHT = CX + RX;
const ADVANCE_MS = 3200;

type BandProps = {
  layer: StoreLayer;
  index: number;
  active: boolean;
  inked: boolean;
  onPoint: (id: StoreLayerId) => void;
};

type GlyphProps = {
  y: number;
};

const bandTop = (index: number): number => TOP + index * BAND;

/** The visible face of a band: the front half of its ring, down one band. */
const bandFace = (index: number): string => {
  const y1 = bandTop(index);
  const y2 = y1 + BAND;
  return `M${LEFT} ${y1} A${RX} ${RY} 0 0 0 ${RIGHT} ${y1} V${y2} A${RX} ${RY} 0 0 1 ${LEFT} ${y2} Z`;
};

const DocumentsGlyph = ({ y }: GlyphProps) => (
  <g>
    {[0, 1, 2].map((row) => (
      <line
        key={row}
        pathLength={1}
        className="ink-draw"
        style={ink(row)}
        x1={CX - 34}
        x2={CX + (row === 2 ? 10 : 34)}
        y1={y - 6 + row * 7}
        y2={y - 6 + row * 7}
      />
    ))}
  </g>
);

const VectorsGlyph = ({ y }: GlyphProps) => (
  <g stroke="none" fill="currentColor">
    {[0.9, 0.35, 0.7, 0.2, 0.55, 0.8, 0.3].map((weight, i) => (
      <circle
        // biome-ignore lint/suspicious/noArrayIndexKey: a fixed, decorative row.
        key={i}
        cx={CX - 36 + i * 12}
        cy={y + 1}
        r={2.6}
        opacity={weight}
        className="ink-fade"
        style={ink(i * 0.6)}
      />
    ))}
  </g>
);

const GraphGlyph = ({ y }: GlyphProps) => (
  <g>
    <path
      d={`M${CX - 30} ${y + 5} L${CX - 6} ${y - 6} L${CX + 18} ${y + 6} L${CX + 34} ${y - 5} M${CX - 6} ${y - 6} L${CX + 34} ${y - 5}`}
      pathLength={1}
      className="ink-draw"
    />
    {[
      [CX - 30, y + 5],
      [CX - 6, y - 6],
      [CX + 18, y + 6],
      [CX + 34, y - 5],
    ].map(([x, cy], i) => (
      <circle
        key={x}
        cx={x}
        cy={cy}
        r={3}
        fill="var(--card)"
        className="ink-fade"
        style={ink(i * 1.5)}
      />
    ))}
  </g>
);

const GLYPHS: Record<StoreLayerId, (props: GlyphProps) => ReactNode> = {
  documents: DocumentsGlyph,
  vectors: VectorsGlyph,
  graph: GraphGlyph,
};

const Band = ({ layer, index, active, inked, onPoint }: BandProps) => {
  const Glyph = GLYPHS[layer.id];
  const mid = bandTop(index) + BAND / 2 + RY / 2;
  return (
    // Hover mirrors the buttons below, which carry the semantics.
    <LayerGroup
      data-inked={inked}
      onMouseEnter={() => onPoint(layer.id)}
      $active={active}
    >
      <LayerFill
        d={bandFace(index)}
        fill="currentColor"
        stroke="none"
        $active={active}
      />
      <Glyph y={mid} />
      <line
        x1={RIGHT + 6}
        x2={RIGHT + 26}
        y1={mid}
        y2={mid}
        strokeDasharray="2 4"
        className="ink-flow"
      />
      <text
        x={RIGHT + 32}
        y={mid - 3}
        stroke="none"
        fill="currentColor"
        className="font-mono text-[10.5px] tracking-[0.12em] uppercase"
      >
        {layer.name}
      </text>
      <text
        x={RIGHT + 32}
        y={mid + 11}
        stroke="none"
        fill="currentColor"
        className="font-mono text-[10.5px] text-muted-foreground"
      >
        {layer.replaces}
      </text>
    </LayerGroup>
  );
};

const Cylinder = () => {
  const bottom = bandTop(STORE_LAYERS.length);
  return (
    <g className="text-foreground">
      <ellipse cx={CX} cy={TOP} rx={RX} ry={RY} />
      <path d={`M${LEFT} ${TOP} V${bottom} M${RIGHT} ${TOP} V${bottom}`} />
      <path d={`M${LEFT} ${bottom} A${RX} ${RY} 0 0 0 ${RIGHT} ${bottom}`} />
      {STORE_LAYERS.slice(1).map((layer, i) => {
        const y = bandTop(i + 1);
        return (
          <path
            key={layer.id}
            d={`M${LEFT} ${y} A${RX} ${RY} 0 0 0 ${RIGHT} ${y}`}
            strokeDasharray="3 3"
            className="text-muted-foreground"
          />
        );
      })}
    </g>
  );
};

type LayerPickerProps = {
  active: StoreLayer;
  point: (id: StoreLayerId) => void;
};

const LayerPicker = ({ active, point }: LayerPickerProps) => (
  <div className="flex flex-col gap-2">
    <div className="flex gap-5">
      {STORE_LAYERS.map((item) => (
        <LayerButton
          key={item.id}
          type="button"
          onClick={() => point(item.id)}
          aria-pressed={item.id === active.id}
          $active={item.id === active.id}
        >
          {item.name}
        </LayerButton>
      ))}
    </div>
    <p className="min-h-[2lh] max-w-md text-sm leading-relaxed text-muted-foreground">
      {active.holds}
    </p>
  </div>
);

export const OnePostgres = () => {
  const rootRef = useRef<HTMLDivElement>(null);
  const visible = useVisible(rootRef);
  const [active, setActive] = useState<StoreLayerId>("documents");
  const [auto, setAuto] = useState(true);

  useEffect(() => {
    if (!visible || !auto || prefersStill()) return;
    const id = setInterval(
      () =>
        setActive((current) => {
          const i = STORE_LAYERS.findIndex((layer) => layer.id === current);
          return STORE_LAYERS[(i + 1) % STORE_LAYERS.length]?.id ?? current;
        }),
      ADVANCE_MS,
    );
    return () => clearInterval(id);
  }, [visible, auto]);

  const point = (id: StoreLayerId) => {
    setAuto(false);
    setActive(id);
  };
  const layer =
    STORE_LAYERS.find((item) => item.id === active) ?? STORE_LAYERS[0];
  const bottom = bandTop(STORE_LAYERS.length);

  return (
    <div ref={rootRef} className="flex flex-col gap-4">
      <svg
        viewBox={`0 0 420 ${bottom + RY + 30}`}
        role="img"
        aria-label="One Postgres holding documents, vectors and the graph"
        className="w-full max-w-md overflow-visible"
        fill="none"
        stroke="currentColor"
        strokeWidth={1}
      >
        <Cylinder />
        {STORE_LAYERS.map((item, index) => (
          <Band
            key={item.id}
            layer={item}
            index={index}
            active={item.id === active}
            inked={visible && item.id === active}
            onPoint={point}
          />
        ))}
        <text
          x={CX}
          y={bottom + RY + 24}
          textAnchor="middle"
          stroke="none"
          fill="currentColor"
          className="font-mono text-[10.5px] text-muted-foreground"
        >
          Postgres 17 · pgvector
        </text>
      </svg>
      <LayerPicker active={layer} point={point} />
    </div>
  );
};
