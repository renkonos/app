import { Badge, RenkonSpinner, StatusBadge } from "@renkonos/ui";
import { Clock3, TriangleAlert } from "lucide-react";
import type { EvalRunnerSnapshot } from "~/server/services";

export type EvalDisplayStatus = EvalRunnerSnapshot["status"] | "completed";

type EvalStatusBadgeProps = {
  status: EvalDisplayStatus;
};

type BrandStatus = "online" | "active" | "offline";

type StatusMeta =
  | {
      kind: "brand";
      $status: BrandStatus;
      label: string;
      spin: boolean;
      showWarn: boolean;
    }
  | {
      kind: "neutral";
      label: string;
      showClock: boolean;
    };

function statusMeta(status: EvalDisplayStatus): StatusMeta {
  switch (status) {
    case "running":
      return {
        kind: "brand",
        $status: "active",
        label: "running",
        spin: true,
        showWarn: false,
      };
    case "succeeded":
    case "completed":
      return {
        kind: "brand",
        $status: "online",
        label: status === "completed" ? "completed" : "succeeded",
        spin: false,
        showWarn: false,
      };
    case "failed":
      return {
        kind: "brand",
        $status: "offline",
        label: "failed",
        spin: false,
        showWarn: true,
      };
    case "canceled":
      return { kind: "neutral", label: "canceled", showClock: false };
  }
  return { kind: "neutral", label: status, showClock: true };
}

/** Job-status chip — theme status tokens via StatusBadge where they apply. */
export function EvalStatusBadge({ status }: EvalStatusBadgeProps) {
  const meta = statusMeta(status);
  if (meta.kind === "neutral") {
    return (
      <Badge variant="outline" className="font-mono text-[11px]">
        {meta.showClock && <Clock3 className="size-3" aria-hidden />}
        {meta.label}
      </Badge>
    );
  }
  return (
    <StatusBadge $status={meta.$status} className="font-mono text-[11px]">
      {meta.spin && (
        <RenkonSpinner
          className="size-3"
          data-icon="inline-start"
          aria-hidden
        />
      )}
      {meta.showWarn && (
        <TriangleAlert
          className="size-3"
          data-icon="inline-start"
          aria-hidden
        />
      )}
      {meta.spin ? <span className="shimmer">{meta.label}</span> : meta.label}
    </StatusBadge>
  );
}
