/**
 * The document journey as a stepper: steps on the left, the active step's
 * diagram on the right. Advances on its own while watched, stops once the
 * visitor picks a step, and holds still under reduced motion. Each diagram
 * inks itself in as its step comes up.
 */
import tw from "@styled-cva/react";
import { useEffect, useRef, useState } from "react";
import { DOCUMENT_JOURNEY, type JourneyStep } from "../content/landing";
import { prefersStill, useVisible } from "../lib/motion";
import { JourneyFigure } from "./journey-figure";

const ADVANCE_MS = 4500;

type StepButtonProps = {
  step: JourneyStep;
  index: number;
  active: boolean;
  select: (index: number) => void;
};

type FigurePlateProps = {
  active: number;
  visible: boolean;
};

const stepNumber = (index: number): string =>
  String(index + 1).padStart(2, "0");

const StepToggle = tw.button(
  [
    "flex w-full flex-col gap-2 border-l py-4 pr-2 pl-5 text-left",
    "transition-colors",
  ],
  {
    variants: {
      $active: {
        true: "border-foreground",
        false: "border-border text-muted-foreground hover:text-foreground",
      },
    },
  },
);

const StepName = tw.span("font-display text-2xl font-medium tracking-tight", {
  variants: { $active: "text-foreground" },
});

const StepButton = ({ step, index, active, select }: StepButtonProps) => (
  <li>
    <StepToggle
      type="button"
      onClick={() => select(index)}
      aria-current={active ? "step" : undefined}
      $active={active}
    >
      <span className="flex items-baseline gap-3">
        <span className="font-mono text-[11px] tabular-nums">
          {stepNumber(index)}
        </span>
        <StepName $active={active}>{step.name}</StepName>
      </span>
      <span
        data-shown={active}
        className="grid transition-[grid-template-rows,opacity] duration-500 ease-out data-[shown=false]:grid-rows-[0fr] data-[shown=false]:opacity-0 data-[shown=true]:grid-rows-[1fr] motion-reduce:transition-none"
      >
        <span className="flex flex-col gap-2 overflow-hidden pl-8">
          <span className="min-h-[2lh] max-w-sm text-sm leading-relaxed text-muted-foreground">
            {step.body}
          </span>
        </span>
      </span>
    </StepToggle>
  </li>
);

const FigurePlate = ({ active, visible }: FigurePlateProps) => {
  const step = DOCUMENT_JOURNEY[active] ?? DOCUMENT_JOURNEY[0];
  return (
    <figure className="flex h-full flex-col divide-y divide-border/60 overflow-hidden rounded-lg border border-border/70 bg-card">
      <div className="grid flex-1 place-items-center px-3 py-6 sm:px-10 sm:py-8">
        {DOCUMENT_JOURNEY.map((item, index) => (
          <div
            key={item.id}
            data-shown={index === active}
            aria-hidden={index !== active}
            className="w-full max-w-[26rem] transition-opacity duration-500 ease-out [grid-area:1/1] data-[shown=false]:opacity-0 motion-reduce:transition-none"
          >
            <JourneyFigure
              step={item.id}
              label={item.figure}
              inked={visible && index === active}
            />
          </div>
        ))}
      </div>
      <figcaption className="flex items-baseline justify-between gap-4 px-5 py-3 font-mono text-[11px]">
        <span className="truncate text-foreground/80">{step.sample}</span>
        <span className="shrink-0 text-muted-foreground tabular-nums">
          {stepNumber(active)} / {stepNumber(DOCUMENT_JOURNEY.length - 1)}
        </span>
      </figcaption>
    </figure>
  );
};

export const JourneyStepper = () => {
  const rootRef = useRef<HTMLDivElement>(null);
  const visible = useVisible(rootRef);
  const [active, setActive] = useState(0);
  const [auto, setAuto] = useState(true);

  useEffect(() => {
    if (!visible || !auto || prefersStill()) return;
    const id = setInterval(
      () => setActive((i) => (i + 1) % DOCUMENT_JOURNEY.length),
      ADVANCE_MS,
    );
    return () => clearInterval(id);
  }, [visible, auto]);

  const select = (index: number) => {
    setAuto(false);
    setActive(index);
  };

  return (
    <div
      ref={rootRef}
      className="grid items-stretch gap-10 lg:grid-cols-12 lg:gap-14"
    >
      <ol className="flex flex-col justify-center lg:col-span-5">
        {DOCUMENT_JOURNEY.map((step, index) => (
          <StepButton
            key={step.id}
            step={step}
            index={index}
            active={index === active}
            select={select}
          />
        ))}
      </ol>
      <div className="order-first lg:order-none lg:col-span-7">
        <FigurePlate active={active} visible={visible} />
      </div>
    </div>
  );
};
