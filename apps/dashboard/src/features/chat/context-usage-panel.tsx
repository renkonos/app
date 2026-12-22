import { Button, cn } from "@renkonos/ui";
import type { UIMessage } from "@tanstack/ai";
import { X } from "lucide-react";
import type { ContextWindowSource } from "~/server/agent/context-window";
import { ComposerAction } from "./composer/composer-action";
import {
  type ContextUsageSegment,
  contextUsageSegments,
  formatTokens,
  lastTurnContextTokens,
  lastTurnUsage,
} from "./message-usage";

type ContextUsageInputs = {
  messages: UIMessage[];
  contextLength: number | null;
  contextWindowSource?: ContextWindowSource;
};

type SegmentBarProps = {
  segments: ContextUsageSegment[];
  segmentTotal: number;
  fillPct: number;
};

export type UsageSummary = {
  used: number;
  contextWindow: number | null;
  pct: number | null;
  segments: ContextUsageSegment[];
  segmentTotal: number;
  title: string;
};

type ContextUsageGaugeProps = {
  summary: UsageSummary;
  open: boolean;
  onToggle: () => void;
};

type ContextUsageDetailsProps = {
  summary: UsageSummary;
  onClose?: () => void;
};

type ContextRingProps = {
  /** 0–100 fill; null draws a faint partial arc (window unknown). */
  pct: number | null;
};

const SegmentBar = ({ segments, segmentTotal, fillPct }: SegmentBarProps) => (
  <div aria-hidden className="flex h-1.5 overflow-hidden rounded-full bg-muted">
    {segments.map((segment) => {
      const share = (segment.tokens / segmentTotal) * fillPct;
      const widthPct = Math.max(2, share);
      return (
        <span
          key={segment.id}
          className={cn("h-full", segment.swatchClass)}
          style={{ width: `${widthPct}%` }}
        />
      );
    })}
  </div>
);

function buildUsageSummary(
  used: number,
  contextLength: number | null,
  contextWindowSource: ContextWindowSource | undefined,
  usage: NonNullable<ReturnType<typeof lastTurnUsage>>,
): UsageSummary {
  const contextWindow =
    contextLength && contextLength > 0
      ? contextLength
      : (usage.contextLength ?? null);
  const pct =
    contextWindow && contextWindow > 0
      ? Math.min(100, Math.round((used / contextWindow) * 100))
      : null;
  const segments = contextUsageSegments(usage);
  const segmentTotal = segments.reduce((n, s) => n + s.tokens, 0) || used;
  const title =
    pct === null
      ? contextWindowSource === "unknown"
        ? `~${used.toLocaleString()} tokens in context. Window unknown — history compaction disabled.`
        : `~${used.toLocaleString()} tokens in context (window size unknown)`
      : `~${used.toLocaleString()} of ${contextWindow?.toLocaleString()} context tokens used`;
  return { used, contextWindow, pct, segments, segmentTotal, title };
}

/** Last-turn usage summary, or null when nothing to show yet. */
export function contextUsageSummary({
  messages,
  contextLength,
  contextWindowSource,
}: ContextUsageInputs): UsageSummary | null {
  const usage = lastTurnUsage(messages);
  const used = lastTurnContextTokens(messages);
  return used === null || !usage
    ? null
    : buildUsageSummary(used, contextLength, contextWindowSource, usage);
}

/** Thin circular fill matching Cursor's context meter chrome. */
function ContextRing({ pct }: ContextRingProps) {
  const size = 16;
  const stroke = 1.75;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const fill = pct === null ? 0.18 : Math.min(1, Math.max(0, pct / 100));
  const offset = c * (1 - fill);

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className="-rotate-90"
      aria-hidden
    >
      <title>Context usage</title>
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        strokeWidth={stroke}
        className="stroke-muted-foreground/25"
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        strokeWidth={stroke}
        strokeDasharray={c}
        strokeDashoffset={offset}
        strokeLinecap="round"
        className="stroke-muted-foreground"
      />
    </svg>
  );
}

/**
 * Collapsed chrome: ring gauge in the composer action bar. Tooltip + click
 * toggles the expanded details sheet.
 */
export function ContextUsageGauge({
  summary,
  open,
  onToggle,
}: ContextUsageGaugeProps) {
  const label =
    summary.pct !== null ? `Context usage ${summary.pct}%` : "Context usage";

  return (
    <ComposerAction tooltip="context usage">
      <Button
        type="button"
        size="icon"
        variant="ghost"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls="context-usage-details"
        aria-label={label}
        title={summary.title}
        className={cn(
          "size-8 text-muted-foreground",
          open && "bg-muted/60 text-foreground",
        )}
      >
        <ContextRing pct={summary.pct} />
      </Button>
    </ComposerAction>
  );
}

/**
 * Expanded sheet above the composer (Cursor layout): title + dismiss, % /
 * tokens row, fill bar, honest category legend.
 */
export function ContextUsageDetails({
  summary,
  onClose,
}: ContextUsageDetailsProps) {
  const { used, contextWindow, pct, segments, segmentTotal } = summary;

  return (
    <section
      id="context-usage-details"
      title={summary.title}
      className="border-b border-border/50 px-3 py-2.5"
      aria-label="Context usage"
    >
      <header className="mb-2 flex items-center justify-between gap-2">
        <h2 className="font-mono text-[11px] font-medium uppercase tracking-widest text-foreground/90">
          Context Usage
        </h2>
        {onClose && (
          <Button
            type="button"
            size="icon"
            variant="ghost"
            onClick={onClose}
            aria-label="Hide context usage"
            className="size-6 text-muted-foreground hover:text-foreground"
          >
            <X className="size-3.5" />
          </Button>
        )}
      </header>

      <div className="mb-1.5 flex items-baseline justify-between gap-3 text-[12px]">
        <span className="font-medium text-foreground/85">
          {pct !== null ? `${pct}% Full` : "In use"}
        </span>
        <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
          ~{formatTokens(used)}
          {contextWindow ? ` / ${formatTokens(contextWindow)}` : ""} Tokens
        </span>
      </div>

      <div className="mb-2.5">
        <SegmentBar
          segments={segments}
          segmentTotal={segmentTotal}
          fillPct={pct ?? 100}
        />
      </div>

      <ul className="space-y-1">
        {segments.map((segment) => (
          <li
            key={segment.id}
            className="flex items-center justify-between gap-2 text-[12px] text-muted-foreground"
          >
            <span className="flex min-w-0 items-center gap-2">
              <span
                aria-hidden
                className={cn(
                  "size-2 shrink-0 rounded-xs",
                  segment.swatchClass,
                )}
              />
              <span className="truncate">{segment.label}</span>
            </span>
            <span className="font-mono text-[11px] tabular-nums">
              {formatTokens(segment.tokens)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
