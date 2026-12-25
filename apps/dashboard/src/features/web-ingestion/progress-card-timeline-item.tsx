import {
  ChunkIcon,
  cn,
  DocumentIcon,
  EmbeddingIcon,
  GraphIcon,
} from "@renkonos/ui";
import { Check, Globe } from "lucide-react";
import type { Stage } from "./stages";

const STAGE_ICONS = {
  fetch: Globe,
  distill: DocumentIcon,
  chunk: ChunkIcon,
  embed: EmbeddingIcon,
  graph: GraphIcon,
} as const;

type StageIconProps = {
  stageId: string;
};

function StageIcon({ stageId }: StageIconProps) {
  const Icon = STAGE_ICONS[stageId as keyof typeof STAGE_ICONS];
  return Icon ? (
    <Icon className="size-4" />
  ) : (
    <EmbeddingIcon className="size-4" />
  );
}

type ProgressCardTimelineItemProps = {
  stage: Stage;
  index: number;
  active: number;
  isLast: boolean;
};

export function ProgressCardTimelineItem({
  stage,
  index,
  active,
  isLast,
}: ProgressCardTimelineItemProps) {
  const isActive = index === active;
  const isDone = index < active;

  return (
    <li
      className="group flex gap-4"
      aria-current={isActive ? "step" : undefined}
    >
      <div className="flex w-9 shrink-0 flex-col items-center">
        <div
          className={cn(
            "relative flex size-9 shrink-0 items-center justify-center rounded-md border-2 transition-colors motion-safe:duration-300",
            isDone &&
              "border-status-healthy/55 bg-status-healthy/15 text-status-healthy",
            isActive &&
              "border-primary bg-primary/15 text-primary shadow-[0_0_0_4px] shadow-primary/15 motion-safe:animate-pulse motion-reduce:animate-none motion-reduce:shadow-none dark:shadow-primary/25",
            !isDone &&
              !isActive &&
              "border-border/50 bg-muted/30 text-muted-foreground/50",
          )}
          aria-hidden
        >
          {isDone ? (
            <Check className="size-4" strokeWidth={2.5} />
          ) : (
            <StageIcon stageId={stage.id} />
          )}
        </div>
        {!isLast ? (
          <div
            className={cn(
              "mt-1 w-0.5 flex-1 min-h-7 rounded-full transition-colors motion-safe:duration-500",
              isDone ? "bg-status-healthy/35" : "bg-border/60",
            )}
            aria-hidden
          />
        ) : null}
      </div>
      <div
        className={cn(
          "min-w-0 flex-1 border-b border-border/35 pb-6 pt-1 last:border-b-0 last:pb-0",
        )}
      >
        <div
          className={cn(
            "text-[15px] font-semibold leading-snug tracking-tight",
            isActive && "text-primary",
            isDone && "text-foreground/85",
            !isDone && !isActive && "text-muted-foreground/65",
          )}
        >
          {stage.label}
        </div>
        <p
          className={cn(
            "mt-1 text-[13px] leading-relaxed",
            isActive ? "text-muted-foreground" : "text-muted-foreground/55",
          )}
        >
          {stage.detail}
        </p>
      </div>
    </li>
  );
}
