import { ProgressCardTimelineItem } from "./progress-card-timeline-item";
import type { Stage } from "./stages";

type ProgressCardTimelineProps = {
  stages: readonly Stage[];
  active: number;
};

export const ProgressCardTimeline = ({
  stages,
  active,
}: ProgressCardTimelineProps) => (
  <ol aria-label="Ingestion stages" className="space-y-0">
    {stages.map((stage, i) => (
      <ProgressCardTimelineItem
        key={stage.id}
        stage={stage}
        index={i}
        active={active}
        isLast={i >= stages.length - 1}
      />
    ))}
  </ol>
);
