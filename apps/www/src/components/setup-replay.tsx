import tw from "@styled-cva/react";
import { RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { COMPOSE_RUN, INSTALL_METHODS } from "../content/install";
import {
  DOCTOR_RUN,
  DOCTOR_SKIPPED,
  type DoctorCheck,
  WIZARD_RUN,
  WIZARD_SUMMARY,
  type WizardEntry,
} from "../content/landing";
import { TabButton } from "./tab-button";

type Tone = "plain" | "strong" | "quiet" | "alert";
type Mark = "quiet" | "pass" | "fail";

type ReplayLine = {
  text: string;
  tone: Tone;
  /** Milliseconds to wait before this line prints. */
  delay: number;
  /** Spaces before the glyph, as the CLI indents. */
  indent?: number;
  /** Sits in a fixed 1ch cell, so fallback-font widths cannot shift the text. */
  glyph?: string;
  mark?: Mark;
};

type Script = {
  id: string;
  label: string;
  lines: readonly ReplayLine[];
};

type ScreenProps = {
  lines: readonly ReplayLine[];
};

/** Beats of a person answering, not a log scrolling past. */
const PAUSE = { line: 60, check: 140, answer: 700, task: 1200 } as const;

const TONE_CLASS: Record<Tone, string> = {
  plain: "text-foreground/90",
  strong: "font-semibold text-foreground",
  quiet: "text-muted-foreground",
  alert: "font-semibold text-destructive",
};

const MARK_CLASS: Record<Mark, string> = {
  quiet: "text-muted-foreground",
  pass: "text-status-healthy",
  fail: "text-destructive",
};

const Glyph = tw.span("inline-block w-[1ch] text-center", {
  variants: { $mark: MARK_CLASS },
});

const blank: ReplayLine = { text: "", tone: "plain", delay: PAUSE.line };

const commandLine = (command: string): ReplayLine => ({
  glyph: "$",
  text: ` ${command}`,
  tone: "strong",
  delay: 400,
});

/* Docker Compose: the install page's own commands, then what Compose prints. */

const shellLine = (line: string): ReplayLine => {
  if (!line) return blank;
  return line.startsWith("#")
    ? { text: line, tone: "quiet", delay: PAUSE.answer }
    : commandLine(line);
};

const SERVICE_WIDTH =
  Math.max(...COMPOSE_RUN.map(({ service }) => service.length)) + 14;

const COMPOSE_LINES: readonly ReplayLine[] = [
  ...(INSTALL_METHODS.find(({ id }) => id === "docker-dist")?.command ?? "")
    .split("\n")
    .map(shellLine),
  ...COMPOSE_RUN.map(
    ({ service, state }): ReplayLine => ({
      indent: 1,
      glyph: "✓",
      mark: "pass",
      text: ` Container ${`renkonos-${service}-1`.padEnd(SERVICE_WIDTH)}${state}`,
      tone: "plain",
      delay: PAUSE.answer,
    }),
  ),
  blank,
  {
    text: "# Dashboard: http://localhost:4860",
    tone: "quiet",
    delay: PAUSE.answer,
  },
  {
    text: "# MCP:       http://localhost:4861/mcp",
    tone: "quiet",
    delay: PAUSE.line,
  },
];

/* `just init`: the clack prompts, each followed by the answer given. */

const clack = (
  glyph: string,
  text: string,
  tone: Tone,
  delay: number,
): ReplayLine => ({
  glyph,
  text: text ? `  ${text}` : "",
  tone,
  delay,
});

const rail = (): ReplayLine => clack("│", "", "plain", PAUSE.line);

const wizardLines = (entry: WizardEntry): readonly ReplayLine[] => {
  switch (entry.kind) {
    case "ask":
      return [
        clack("◇", entry.prompt, "plain", PAUSE.line),
        clack("│", entry.answer, "quiet", PAUSE.answer),
        rail(),
      ];
    case "task":
      return [clack("◇", entry.text, "plain", PAUSE.task), rail()];
    case "log":
      return [clack("◆", entry.text, "plain", PAUSE.task), rail()];
  }
};

const INIT_LINES: readonly ReplayLine[] = [
  commandLine("just init"),
  clack("┌", "RenkonOS setup wizard", "plain", 500),
  rail(),
  ...WIZARD_RUN.flatMap(wizardLines),
  // The `p.note` summary, minus its box: the web font has no box-drawing glyphs.
  clack("◇", "RenkonOS ready", "plain", PAUSE.task),
  ...WIZARD_SUMMARY.map((line) => clack("│", line, "plain", PAUSE.line)),
  rail(),
  clack("└", "All set!", "plain", PAUSE.answer),
];

/* `bun run doctor`: one line per check, the why beneath, then the fixes. */

const NAME_WIDTH =
  Math.max(...DOCTOR_RUN.map((check) => check.name.length)) + 2;

const checkLines = (check: DoctorCheck): readonly ReplayLine[] => {
  const failed = check.status === "fail";
  const row: ReplayLine = {
    indent: 2,
    glyph: failed ? "✗" : "✓",
    mark: check.status,
    text: ` ${check.name.padEnd(NAME_WIDTH)}${check.message}`,
    tone: "plain",
    delay: failed ? PAUSE.task : PAUSE.check,
  };
  const why: readonly ReplayLine[] = check.hint
    ? [
        {
          indent: NAME_WIDTH + 4,
          text: check.hint,
          tone: "quiet",
          delay: PAUSE.line,
        },
      ]
    : [];
  return [row, ...why];
};

const doctorSummary = (): readonly ReplayLine[] => {
  const failed = DOCTOR_RUN.filter((check) => check.status === "fail");
  const passed = DOCTOR_RUN.length - failed.length;
  const steps = [
    ...failed.flatMap((check) => (check.fix ? [check.fix] : [])),
    "bun run doctor",
  ];
  return [
    blank,
    {
      text: `Blocked — ${passed} ok · 0 warnings · ${failed.length} failed`,
      tone: "alert",
      delay: PAUSE.answer,
    },
    blank,
    { text: "Next steps:", tone: "strong", delay: PAUSE.line },
    ...steps.map(
      (step, i): ReplayLine => ({
        indent: 2,
        text: `${i + 1}. ${step}`,
        tone: "plain",
        delay: PAUSE.check,
      }),
    ),
  ];
};

const DOCTOR_LINES: readonly ReplayLine[] = [
  commandLine("bun run doctor"),
  blank,
  {
    text: "RenkonOS doctor darwin · dev (.env) · docker: colima",
    tone: "strong",
    delay: 500,
  },
  blank,
  ...DOCTOR_RUN.flatMap(checkLines),
  {
    indent: 2,
    text: `– skipped: ${DOCTOR_SKIPPED.join(", ")}`,
    tone: "quiet",
    delay: PAUSE.check,
  },
  ...doctorSummary(),
];

const SCRIPTS: readonly Script[] = [
  { id: "compose", label: "docker compose", lines: COMPOSE_LINES },
  { id: "init", label: "just init", lines: INIT_LINES },
  { id: "doctor", label: "doctor", lines: DOCTOR_LINES },
];

const prefersReducedMotion = (): boolean =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** How many lines have printed; all of them without JS or with reduced motion. */
const useReplay = (lines: readonly ReplayLine[]): number => {
  const [shown, setShown] = useState(lines.length);

  useEffect(() => {
    if (prefersReducedMotion()) return;
    let count = 0;
    let timer: ReturnType<typeof setTimeout>;
    const print = () => {
      count += 1;
      setShown(count);
      if (count < lines.length) timer = setTimeout(print, lines[count].delay);
    };
    setShown(0);
    timer = setTimeout(print, lines[0].delay);
    return () => clearTimeout(timer);
  }, [lines]);

  return shown;
};

const Line = ({
  text,
  tone,
  indent = 0,
  glyph,
  mark = "quiet",
}: ReplayLine) => (
  <div className="min-h-[1lh] whitespace-pre">
    {" ".repeat(indent)}
    {glyph ? <Glyph $mark={mark}>{glyph}</Glyph> : null}
    <span className={TONE_CLASS[tone]}>{text}</span>
  </div>
);

const Screen = ({ lines }: ScreenProps) => {
  const shown = useReplay(lines);
  const screen = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = screen.current;
    if (el && shown > 0 && !prefersReducedMotion()) {
      el.scrollTop = el.scrollHeight;
    }
  }, [shown]);

  return (
    <div
      ref={screen}
      className="h-[25rem] overflow-auto p-5 font-mono text-xs leading-relaxed"
    >
      {lines.slice(0, shown).map((line, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the script is static and only grows.
        <Line key={i} {...line} />
      ))}
    </div>
  );
};

/** Replays of the Docker start, the setup wizard, and the health check. */
export const SetupReplay = () => {
  const [scriptId, setScriptId] = useState(SCRIPTS[0].id);
  const [run, setRun] = useState(0);
  const script = SCRIPTS.find((item) => item.id === scriptId) ?? SCRIPTS[0];

  return (
    <div className="overflow-hidden rounded-lg border border-border/70 bg-card">
      <div className="flex items-center justify-between gap-2 border-b border-border/50 pr-2">
        <div className="flex min-w-0 overflow-x-auto px-2">
          {SCRIPTS.map((item) => (
            <TabButton
              key={item.id}
              active={item.id === script.id}
              onSelect={() => setScriptId(item.id)}
            >
              {item.label}
            </TabButton>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setRun((value) => value + 1)}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2.5 font-mono text-[11px] text-muted-foreground transition-colors hover:text-foreground"
        >
          <RotateCcw className="size-3" aria-hidden="true" />
          <span className="sr-only sm:not-sr-only">Replay</span>
        </button>
      </div>
      <Screen key={`${script.id}-${run}`} lines={script.lines} />
    </div>
  );
};
