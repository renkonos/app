import { Badge, Button, RenkonSpinner } from "@renkonos/ui";
import tw from "@styled-cva/react";
import {
  ChevronDown,
  ChevronUp,
  Cpu,
  Loader2,
  Play,
  RefreshCw,
  Square,
  Terminal,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { CopyButton } from "~/components/copy-button";
import { SettingsCard } from "~/components/settings-card";
import { useSidecarsStatusQuery } from "~/lib/sidecars-query";
import {
  controlSidecar,
  type DockerControlStatusDto,
  getSidecarControlStatus,
  type SidecarControlAction,
  type SidecarId,
  type SidecarStatusDto,
} from "~/server/services/sidecars";

const ControlStatus = tw.span("", {
  variants: {
    $ready: { true: "text-status-healthy", false: "text-muted-foreground" },
  },
});

type SidecarGuideInfo = {
  prepareCmd: string;
  prepareLabel: string;
  runCmd: string;
  envSnippet: string;
};

const SIDECAR_GUIDES: Record<SidecarId, SidecarGuideInfo> = {
  tts: {
    prepareCmd: "just build-sidecar tts",
    prepareLabel: "Build with Dagger",
    runCmd: "just sidecar tts",
    envSnippet:
      "RENKONOS_TTS_SIDECAR_URL=http://localhost:8088\nRENKONOS_TTS_SIDECAR_URL_CONTAINER=http://tts-sidecar:80",
  },
  stt: {
    prepareCmd: "just build-sidecar stt",
    prepareLabel: "Build with Dagger",
    runCmd: "just sidecar stt",
    envSnippet:
      "RENKONOS_STT_SIDECAR_URL=http://localhost:8089\nRENKONOS_STT_SIDECAR_URL_CONTAINER=http://stt-sidecar:80",
  },
  extraction: {
    prepareCmd: "just build-sidecar extraction",
    prepareLabel: "Build with Dagger",
    runCmd: "just sidecar extraction",
    envSnippet:
      "RENKONOS_EXTRACTION_SIDECAR_URL=http://localhost:8086\nRENKONOS_EXTRACTION_SIDECAR_URL_CONTAINER=http://extraction-sidecar:80",
  },
  resolution: {
    prepareCmd: "just build-sidecar resolution",
    prepareLabel: "Build with Dagger",
    runCmd: "just sidecar resolution",
    envSnippet:
      "RENKONOS_SPLINK_URL=http://localhost:8087\nRENKONOS_SPLINK_URL_CONTAINER=http://resolution-sidecar:80",
  },
  searxng: {
    prepareCmd: "docker compose --profile searxng pull searxng",
    prepareLabel: "Pull image",
    runCmd: "just sidecar searxng",
    envSnippet:
      "RENKONOS_SEARXNG_URL=http://localhost:8888\nRENKONOS_SEARXNG_URL_CONTAINER=http://searxng:8080",
  },
};

type SidecarsCardProps = {
  initialSidecars: SidecarStatusDto[];
  initialControl: DockerControlStatusDto;
  isAdmin: boolean;
};

type SidecarControlHandler = (
  sidecar: SidecarStatusDto,
  action: SidecarControlAction,
) => Promise<void>;

function useSidecarActions(
  initialSidecars: SidecarStatusDto[],
  initialControl: DockerControlStatusDto,
) {
  const sidecarsQuery = useSidecarsStatusQuery({
    initialData: initialSidecars,
  });
  const [control, setControl] =
    useState<DockerControlStatusDto>(initialControl);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [pendingSidecar, setPendingSidecar] = useState<SidecarId | null>(null);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      const [, updatedControl] = await Promise.all([
        sidecarsQuery.refetch(),
        getSidecarControlStatus(),
      ]);
      setControl(updatedControl);
    } catch {
      // Keep existing status if refresh fails
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleControl: SidecarControlHandler = async (sidecar, action) => {
    setPendingSidecar(sidecar.id);
    try {
      const result = await controlSidecar({
        data: { sidecarId: sidecar.id, action },
      });
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      toast.success(
        `${sidecar.name}: ${action === "start" ? "start requested" : "stop requested"}`,
      );
      await handleRefresh();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Docker control failed",
      );
    } finally {
      setPendingSidecar(null);
    }
  };

  return {
    control,
    handleControl,
    handleRefresh,
    isRefreshing: isRefreshing || sidecarsQuery.isFetching,
    pendingSidecar,
    sidecars: sidecarsQuery.data ?? [],
  };
}

export const SidecarsCard = ({
  initialSidecars,
  initialControl,
  isAdmin,
}: SidecarsCardProps) => {
  const {
    control,
    handleControl,
    handleRefresh,
    isRefreshing,
    pendingSidecar,
    sidecars,
  } = useSidecarActions(initialSidecars, initialControl);

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const activeCount = sidecars.filter((s) => s.online).length;

  return (
    <SettingsCard
      icon={Cpu}
      title="Sidecars & Microservices"
      description="Live health plus start/stop controls for local Docker sidecars."
      action={
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={handleRefresh}
          disabled={isRefreshing}
        >
          {isRefreshing ? (
            <RenkonSpinner data-icon="inline-start" />
          ) : (
            <RefreshCw data-icon="inline-start" className="size-3.5" />
          )}
          Refresh
        </Button>
      }
    >
      <div className="space-y-4">
        <SidecarsSummary
          activeCount={activeCount}
          control={control}
          isAdmin={isAdmin}
          total={sidecars.length}
        />
        <SidecarRows
          control={control}
          expandedId={expandedId}
          isAdmin={isAdmin}
          pendingSidecar={pendingSidecar}
          sidecars={sidecars}
          onControl={handleControl}
          onToggle={(id) => setExpandedId(expandedId === id ? null : id)}
        />
      </div>
    </SettingsCard>
  );
};

type SidecarsSummaryProps = {
  activeCount: number;
  control: DockerControlStatusDto;
  isAdmin: boolean;
  total: number;
};

function SidecarsSummary({
  activeCount,
  control,
  isAdmin,
  total,
}: SidecarsSummaryProps) {
  const controlDetails = isAdmin
    ? control.details
    : "Docker controls require administrator access.";
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
      <span>
        {activeCount} of {total} sidecars online
      </span>
      <div className="flex items-center gap-2">
        <ControlStatus $ready={isAdmin && control.available}>
          {controlDetails}
        </ControlStatus>
        <span className="text-[11px]">Quick launch:</span>
        <code className="rounded bg-muted/60 px-1.5 py-0.5 font-mono text-[11px]">
          just voice
        </code>
        <CopyButton value="just voice" label="just voice command" />
      </div>
    </div>
  );
}

type SidecarRowsProps = {
  control: DockerControlStatusDto;
  expandedId: string | null;
  isAdmin: boolean;
  pendingSidecar: string | null;
  sidecars: SidecarStatusDto[];
  onControl: SidecarControlHandler;
  onToggle: (id: string) => void;
};

function SidecarRows({
  control,
  expandedId,
  isAdmin,
  pendingSidecar,
  sidecars,
  onControl,
  onToggle,
}: SidecarRowsProps) {
  return (
    <div className="divide-y divide-border/40 rounded-lg border border-border/50 bg-muted/10">
      {sidecars.map((sc) => (
        <SidecarRow
          key={sc.id}
          sidecar={sc}
          isExpanded={expandedId === sc.id}
          canControl={isAdmin && sc.dockerControllable}
          controlAvailable={control.available}
          controlDetails={control.details}
          isPending={pendingSidecar === sc.id}
          onControl={onControl}
          onToggle={() => onToggle(sc.id)}
        />
      ))}
    </div>
  );
}

type SidecarRowProps = {
  sidecar: SidecarStatusDto;
  isExpanded: boolean;
  canControl: boolean;
  controlAvailable: boolean;
  controlDetails: string;
  isPending: boolean;
  onControl: SidecarControlHandler;
  onToggle: () => void;
};

function SidecarRow({
  sidecar: sc,
  isExpanded,
  canControl,
  controlAvailable,
  controlDetails,
  isPending,
  onControl,
  onToggle,
}: SidecarRowProps) {
  const guide = SIDECAR_GUIDES[sc.id];

  return (
    <div className="p-4 space-y-3">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="font-medium text-sm text-foreground">
              {sc.name}
            </span>
            <StatusBadge status={sc} />
          </div>
          <p className="text-xs text-muted-foreground">{sc.role}</p>
          {sc.url ? (
            <p className="font-mono text-[11px] text-muted-foreground/80">
              {sc.url}
            </p>
          ) : null}
        </div>

        <div className="flex items-center gap-3">
          <div className="font-mono text-[11px]">
            {sc.online && sc.latencyMs !== null ? (
              <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                {sc.latencyMs}ms
              </span>
            ) : (
              <span className="text-muted-foreground">
                {sc.details ?? (sc.configured ? "Offline" : "Unconfigured")}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1">
            {canControl ? (
              <Button
                type="button"
                variant={sc.online ? "outline" : "default"}
                size="sm"
                className="h-7 gap-1 text-[11px]"
                disabled={isPending || !controlAvailable}
                title={!controlAvailable ? controlDetails : undefined}
                onClick={() => {
                  if (controlAvailable) {
                    void onControl(sc, sc.online ? "stop" : "start");
                  }
                }}
              >
                {isPending ? (
                  <Loader2 className="size-3 animate-spin" aria-hidden />
                ) : sc.online ? (
                  <Square className="size-3" aria-hidden />
                ) : (
                  <Play className="size-3" aria-hidden />
                )}
                {sc.online ? "Stop" : "Start"}
              </Button>
            ) : null}

            {guide ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 gap-1 text-[11px] text-muted-foreground hover:text-foreground"
                onClick={onToggle}
              >
                <Terminal className="size-3" />
                <span>Guide</span>
                {isExpanded ? (
                  <ChevronUp className="size-3" />
                ) : (
                  <ChevronDown className="size-3" />
                )}
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      {isExpanded && guide ? <SidecarGuideDrawer guide={guide} /> : null}
    </div>
  );
}

type SidecarGuideDrawerProps = {
  guide: SidecarGuideInfo;
};

function SidecarGuideDrawer({ guide }: SidecarGuideDrawerProps) {
  return (
    <div className="mt-3 rounded-md border border-border/60 bg-muted/30 p-3 text-xs space-y-2.5">
      <div className="flex items-center justify-between">
        <span className="font-medium text-foreground">
          Image Preparation & Launch Instructions
        </span>
      </div>

      <div className="space-y-2 font-mono text-[11px]">
        <div className="flex items-center justify-between rounded bg-background/80 px-2.5 py-1.5 border border-border/40">
          <div>
            <span className="text-muted-foreground select-none">
              # 1. {guide.prepareLabel}:{" "}
            </span>
            <span className="text-foreground">{guide.prepareCmd}</span>
          </div>
          <CopyButton
            value={guide.prepareCmd}
            label="Image preparation command"
          />
        </div>

        <div className="flex items-center justify-between rounded bg-background/80 px-2.5 py-1.5 border border-border/40">
          <div>
            <span className="text-muted-foreground select-none">
              # 2. Start container:{" "}
            </span>
            <span className="text-foreground">{guide.runCmd}</span>
          </div>
          <CopyButton value={guide.runCmd} label="Launch command" />
        </div>

        <div className="flex items-center justify-between rounded bg-background/80 px-2.5 py-1.5 border border-border/40">
          <div className="min-w-0 whitespace-pre-line pr-2">
            <span className="text-muted-foreground select-none">
              # 3. Environment:{" "}
            </span>
            <span className="text-foreground">{guide.envSnippet}</span>
          </div>
          <CopyButton value={guide.envSnippet} label="Environment variable" />
        </div>
      </div>
    </div>
  );
}

type StatusBadgeProps = {
  status: SidecarStatusDto;
};

function StatusBadge({ status }: StatusBadgeProps) {
  if (!status.configured) {
    return (
      <Badge variant="outline" className="text-[10px] uppercase font-mono">
        Unconfigured
      </Badge>
    );
  }
  if (status.online) {
    return (
      <Badge
        variant="secondary"
        className="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20 text-[10px] uppercase font-mono"
      >
        Online
      </Badge>
    );
  }
  return (
    <Badge
      variant="destructive"
      className="text-[10px] uppercase font-mono opacity-80"
    >
      Unreachable
    </Badge>
  );
}
