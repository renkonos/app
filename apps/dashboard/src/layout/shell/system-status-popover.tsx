import type { InferenceProviderType } from "@renkonos/core";
import {
  Button,
  cn,
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@renkonos/ui";
import type { LucideIcon } from "lucide-react";
import {
  Cloud,
  Cpu,
  GitMerge,
  Globe2,
  LayoutDashboard,
  Loader2,
  Mic,
  Plug,
  RefreshCw,
  ScanSearch,
  Server,
  Terminal,
  Volume2,
} from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { useLlmProviderStatusQuery } from "~/lib/llm-provider-status-query";
import { useSidecarsStatusQuery } from "~/lib/sidecars-query";
import type { LlmProviderStatusDto } from "~/server/services/llm-provider-status";
import type { SidecarId, SidecarStatusDto } from "~/server/services/sidecars";

type SystemStatusPopoverProps = {
  buildSha: string | undefined;
};

type ServiceState = "online" | "offline" | "unconfigured";

/** Groups a descriptor for the trigger's separate Sidecars/Providers icon strips. */
type ServiceKind = "core" | "sidecar" | "provider";

type ServiceRowProps = {
  service: ServiceDescriptor;
};

type ServiceStatusDotProps = {
  className?: string;
  state: ServiceState;
};

type ServiceDescriptor = {
  detail: string;
  icon: LucideIcon;
  id: string;
  kind: ServiceKind;
  name: string;
  state: ServiceState;
  statusText: string;
};

type SystemStatusData = {
  hasChecked: boolean;
  isRefreshing: boolean;
  lastCheckedAt: Date | null;
  offlineCount: number;
  onlineCount: number;
  refresh: () => Promise<void>;
  services: ServiceDescriptor[];
  summary: string;
};

type SystemStatusTriggerProps = {
  status: SystemStatusData;
};

type SystemStatusPanelProps = {
  buildSha: string | undefined;
  status: SystemStatusData;
};

const SIDECAR_ICONS: Record<SidecarId, LucideIcon> = {
  tts: Volume2,
  stt: Mic,
  extraction: ScanSearch,
  resolution: GitMerge,
  searxng: Globe2,
};

const PROVIDER_ICONS: Record<InferenceProviderType, LucideIcon> = {
  ollama: Cpu,
  openrouter: Cloud,
  "openai-compatible": Plug,
  "claude-cli": Terminal,
};

const SERVICE_STATE_LABELS: Record<ServiceState, string> = {
  online: "Online",
  offline: "Offline",
  unconfigured: "Not configured",
};

/** Shared by sidecars and LLM providers — both DTOs carry the same tri-state signal. */
type PingedStatus = {
  configured: boolean;
  online: boolean;
  latencyMs: number | null;
  details?: string;
};

const serviceState = (status: PingedStatus): ServiceState => {
  if (!status.configured) return "unconfigured";
  return status.online ? "online" : "offline";
};

const serviceStateClass = (state: ServiceState): string => {
  if (state === "online") return "bg-status-healthy";
  if (state === "offline") return "bg-destructive";
  return "bg-muted-foreground/50";
};

const serviceStateTextClass = (state: ServiceState): string => {
  if (state === "online") return "text-status-healthy";
  if (state === "offline") return "text-destructive";
  return "text-muted-foreground";
};

const formatPingedStatus = (status: PingedStatus): string =>
  status.online && status.latencyMs !== null
    ? `${status.latencyMs}ms response`
    : (status.details ?? SERVICE_STATE_LABELS[serviceState(status)]);

const buildServiceDescriptors = (
  sidecars: SidecarStatusDto[],
  providers: LlmProviderStatusDto[],
): ServiceDescriptor[] => [
  {
    id: "dashboard",
    name: "Dashboard",
    detail: "RenkonOS web interface",
    icon: LayoutDashboard,
    state: "online",
    statusText: "Serving this session",
    kind: "core",
  },
  ...sidecars.map((sidecar) => ({
    id: sidecar.id,
    name: sidecar.name,
    detail: sidecar.role,
    icon: SIDECAR_ICONS[sidecar.id],
    state: serviceState(sidecar),
    statusText: formatPingedStatus(sidecar),
    kind: "sidecar" as const,
  })),
  ...providers.map((provider) => ({
    id: provider.id,
    name: provider.name,
    detail: provider.role,
    icon: PROVIDER_ICONS[provider.id],
    state: serviceState(provider),
    statusText: formatPingedStatus(provider),
    kind: "provider" as const,
  })),
];

const ServiceStatusDot = ({ className, state }: ServiceStatusDotProps) => (
  <span
    className={cn(
      "size-1.5 shrink-0 rounded-full",
      serviceStateClass(state),
      className,
    )}
    aria-hidden
  />
);

function useSystemStatus(): SystemStatusData {
  const sidecarsQuery = useSidecarsStatusQuery();
  const providersQuery = useLlmProviderStatusQuery();
  const sidecars = sidecarsQuery.data ?? [];
  const providers = providersQuery.data ?? [];
  const refresh = useCallback(async () => {
    await Promise.all([sidecarsQuery.refetch(), providersQuery.refetch()]);
  }, [sidecarsQuery.refetch, providersQuery.refetch]);

  const services = useMemo(
    () => buildServiceDescriptors(sidecars, providers),
    [sidecars, providers],
  );
  const optional = services.filter((service) => service.kind !== "core");
  const onlineCount = optional.filter(
    (service) => service.state === "online",
  ).length;
  const offlineCount = optional.filter(
    (service) => service.state === "offline",
  ).length;
  const unconfiguredCount = optional.filter(
    (service) => service.state === "unconfigured",
  ).length;

  const hasChecked =
    sidecarsQuery.dataUpdatedAt > 0 && providersQuery.dataUpdatedAt > 0;
  const isError = sidecarsQuery.isError || providersQuery.isError;
  const summary = !hasChecked
    ? "Checking optional services…"
    : isError
      ? "Service check unavailable"
      : offlineCount > 0
        ? `${onlineCount} online · ${offlineCount} need attention`
        : unconfiguredCount === optional.length
          ? "Core online · nothing else enabled"
          : `${onlineCount} online · ${unconfiguredCount} optional`;

  return {
    hasChecked,
    isRefreshing: sidecarsQuery.isFetching || providersQuery.isFetching,
    lastCheckedAt: hasChecked
      ? new Date(
          Math.max(sidecarsQuery.dataUpdatedAt, providersQuery.dataUpdatedAt),
        )
      : null,
    offlineCount,
    onlineCount,
    refresh,
    services,
    summary,
  };
}

export function SystemStatusPopover({ buildSha }: SystemStatusPopoverProps) {
  const [open, setOpen] = useState(false);
  const status = useSystemStatus();

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (nextOpen) void status.refresh();
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <SystemStatusTrigger status={status} />
      <SystemStatusPanel buildSha={buildSha} status={status} />
    </Popover>
  );
}

function SystemStatusTrigger({ status }: SystemStatusTriggerProps) {
  const dotClass = !status.hasChecked
    ? "bg-status-active"
    : status.offlineCount > 0
      ? "bg-destructive"
      : "bg-status-healthy";

  const label = !status.hasChecked
    ? "Checking services…"
    : status.offlineCount > 0
      ? `${status.onlineCount} online · ${status.offlineCount} offline`
      : `System online · ${status.onlineCount} ready`;

  return (
    <PopoverTrigger
      render={
        <button
          type="button"
          aria-label="View system service status"
          className={cn(
            "inline-flex h-5 items-center gap-1.5 rounded-sm px-1.5 font-mono text-[11px] text-status-bar-foreground/85",
            [
              "transition-colors hover:bg-status-bar-foreground/10",
              "hover:text-status-bar-foreground",
            ],
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
          )}
        />
      }
    >
      <span
        className={cn("size-1.5 shrink-0 rounded-full", dotClass)}
        aria-hidden
      />
      <span className="truncate tabular-nums">{label}</span>
    </PopoverTrigger>
  );
}

function SystemStatusPanel({ buildSha, status }: SystemStatusPanelProps) {
  const checkedLabel = status.lastCheckedAt
    ? `Checked ${status.lastCheckedAt.toLocaleTimeString([], {
        hour: "numeric",
        minute: "2-digit",
      })}`
    : "Checking now";

  return (
    <PopoverContent
      side="top"
      align="start"
      sideOffset={8}
      className="w-[380px] max-w-[calc(100vw-2rem)] gap-0 overflow-hidden p-0 shadow-lg"
    >
      <PopoverHeader className="border-b border-border/60 bg-muted/10 px-4 py-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-2.5">
            <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md border border-status-healthy/20 bg-status-healthy/10 text-status-healthy">
              <Server className="size-3.5" aria-hidden />
            </span>
            <div className="min-w-0">
              <PopoverTitle className="flex items-center gap-2">
                Runtime services
              </PopoverTitle>
              <PopoverDescription className="mt-1 text-xs">
                {status.summary}
              </PopoverDescription>
            </div>
          </div>

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Refresh service status"
                  onClick={() => void status.refresh()}
                  disabled={status.isRefreshing}
                />
              }
            >
              {status.isRefreshing ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
              ) : (
                <RefreshCw className="size-3.5" aria-hidden />
              )}
            </TooltipTrigger>
            <TooltipContent>Refresh status</TooltipContent>
          </Tooltip>
        </div>
      </PopoverHeader>

      <div className="border-b border-border/60 px-3 py-2">
        <div className="flex items-center justify-between px-2 font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
          <span>Service registry</span>
          <span className="tabular-nums">{status.services.length}</span>
        </div>
      </div>

      <div className="max-h-[340px] overflow-y-auto p-2">
        {status.services.map((service) => (
          <ServiceRow key={service.id} service={service} />
        ))}
      </div>

      <div className="flex items-center justify-between border-t border-border/60 px-4 py-2.5 font-mono text-[11px] text-muted-foreground">
        <span>{checkedLabel}</span>
        <span className="tabular-nums">Build {buildSha ?? "dev"}</span>
      </div>
    </PopoverContent>
  );
}

function ServiceRow({ service }: ServiceRowProps) {
  const Icon = service.icon;

  return (
    <div className="group flex items-center gap-2.5 rounded-md border border-transparent px-2 py-2.5 transition-colors hover:border-border/50 hover:bg-muted/40">
      <span
        className={cn(
          "relative flex size-8 shrink-0 items-center justify-center rounded-md bg-muted/70 ring-1 ring-border/30",
          serviceStateTextClass(service.state),
        )}
      >
        <Icon className="size-3.5" aria-hidden />
        <ServiceStatusDot
          state={service.state}
          className="absolute bottom-1 right-1 ring-2 ring-muted/70"
        />
      </span>

      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-xs font-medium text-foreground">
            {service.name}
          </span>
          <span
            className={cn(
              "shrink-0 font-mono text-[11px] tabular-nums",
              serviceStateTextClass(service.state),
            )}
          >
            {service.state === "unconfigured"
              ? SERVICE_STATE_LABELS[service.state]
              : service.statusText}
          </span>
        </div>
        <p className="truncate text-[11px] text-muted-foreground">
          {service.detail}
        </p>
      </div>
    </div>
  );
}
