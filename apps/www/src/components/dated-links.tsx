import { type ReactNode, useRef } from "react";
import { DOCUMENT_JOURNEY } from "../content/landing";
import { useVisible } from "../lib/motion";
import { JourneyFigure } from "./journey-figure";

type DatedRow = {
  label: string;
  value: ReactNode;
};

const DATE_STEP = DOCUMENT_JOURNEY.find((step) => step.id === "date");

/** One argument per line so `asOf` never wraps away from its date. The seal
    underline ties it to the cut drawn on the timeline figure. */
const ToolCall = () => (
  <code className="flex flex-col gap-0.5 font-mono text-xs text-foreground/90">
    <span>memory_search</span>
    <span className="pl-3 text-muted-foreground">
      query: <span className="text-foreground/90">"billing owner"</span>
    </span>
    <span className="pl-3 text-muted-foreground">
      asOf:{" "}
      <span className="text-foreground underline decoration-maple-seal decoration-2 underline-offset-4">
        2026-03-15
      </span>
    </span>
  </code>
);

/** A question about March, the dated tool call, and the answer it gets. */
const ROWS: readonly DatedRow[] = [
  { label: "ask", value: "Who owned billing in March?" },
  { label: "tool", value: <ToolCall /> },
  {
    label: "answer",
    value:
      "Priya Nair. Alex owned billing until February; Priya has owned it since.",
  },
];

/** Links that remember when they were true, shown on the timeline figure. */
export const DatedLinks = () => {
  const rootRef = useRef<HTMLDivElement>(null);
  const visible = useVisible(rootRef);

  return (
    <div
      ref={rootRef}
      className="grid items-center gap-12 lg:grid-cols-12 lg:gap-14"
    >
      <div className="flex min-w-0 flex-col gap-8 lg:col-span-5">
        <div className="flex flex-col gap-4">
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
            Time
          </p>
          <h2 className="font-display text-3xl leading-tight font-medium tracking-tight text-balance sm:text-4xl">
            Ask who owned it in March, not just today.
          </h2>
          <p className="max-w-md text-base leading-relaxed text-muted-foreground">
            Every link in the graph remembers when it was true. Search and the
            graph tools take an <code className="font-mono text-sm">asOf</code>{" "}
            date, so an agent can answer for any point in time, and old facts
            stay findable after they change.
          </p>
        </div>
        <dl className="flex flex-col divide-y divide-border/50 border-y border-border/50">
          {ROWS.map((row) => (
            <div
              key={row.label}
              className="grid grid-cols-[4.5rem_1fr] items-baseline gap-4 py-3"
            >
              <dt className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
                {row.label}
              </dt>
              <dd className="text-sm leading-relaxed text-foreground">
                {row.value}
              </dd>
            </div>
          ))}
        </dl>
      </div>
      <figure className="rounded-lg border border-border/70 bg-card px-3 py-6 sm:px-10 sm:py-8 lg:col-span-7">
        <div className="mx-auto w-full max-w-[30rem]">
          <JourneyFigure
            step="date"
            label={DATE_STEP?.figure ?? "A timeline of who owned billing"}
            inked={visible}
          />
        </div>
      </figure>
    </div>
  );
};
