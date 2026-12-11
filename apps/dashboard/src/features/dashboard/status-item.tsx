import { cn, StatusBadge } from "@renkonos/ui";

type StatusItemProps = {
  label: string;
  status: "online" | "offline";
};

export const StatusItem = ({ label, status }: StatusItemProps) => (
  <div className="flex items-center justify-between gap-4">
    <div className="flex items-center gap-3">
      <div
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          status === "online" ? "bg-status-healthy" : "bg-destructive",
        )}
        aria-hidden
      />
      <span className="text-sm text-foreground">{label}</span>
    </div>
    <StatusBadge
      $status={status}
      className="h-5 font-mono text-[11px] uppercase tracking-widest"
    >
      {status}
    </StatusBadge>
  </div>
);
