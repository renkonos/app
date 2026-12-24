import {
  CopyId,
  LayoutControls,
  type PanelFlag,
  StatusBarFrame,
  StatusEnd,
  type ViewsLayout,
} from "@renkonos/ui";
import { useRootLoaderData } from "~/hooks/use-root-loader-data";
import { useAppState } from "~/providers/app-state";
import { SystemStatusPopover } from "./system-status-popover";

export type StatusBarProps = {
  readonly layout?: ViewsLayout;
  readonly primary?: PanelFlag;
  readonly secondary?: PanelFlag;
  readonly onReset?: () => void;
};

/**
 * Quiet bottom console strip anchored to the workbench frame.
 * Owns runtime service health, copyable workspace/build IDs, and customizable
 * side-panel layout controls.
 */
export function StatusBar({
  layout,
  primary,
  secondary,
  onReset,
}: StatusBarProps) {
  const { buildInfo } = useRootLoaderData();
  const { workspaceId } = useAppState();
  const shortSha = buildInfo.sha?.slice(0, 7);

  return (
    <StatusBarFrame aria-label="System status">
      <StatusEnd>
        <SystemStatusPopover buildSha={shortSha} />
        {/* Phones: no room for the workspace id. */}
        <span aria-hidden className="opacity-35 max-sm:hidden">
          |
        </span>
        <span className="min-w-0 max-sm:hidden">
          <CopyId
            text={workspaceId}
            label={`workspace ${workspaceId.slice(0, 8)}`}
            tip="Copy workspace ID"
          />
        </span>
      </StatusEnd>

      <StatusEnd $end="end">
        {layout && (
          <span className="flex items-center gap-2 max-sm:hidden">
            <LayoutControls
              primary={layout.hasPrimary && primary ? primary : null}
              secondary={layout.hasSecondary && secondary ? secondary : null}
              onReset={onReset ?? layout.reset}
              resetTip="Restore default panel layout"
            />
          </span>
        )}
        {shortSha ? (
          <CopyId
            text={buildInfo.sha ?? shortSha}
            label={`build ${shortSha}`}
            tip="Copy build commit SHA"
          />
        ) : (
          <span className="tabular-nums">build dev</span>
        )}
      </StatusEnd>
    </StatusBarFrame>
  );
}
