import tw from "@styled-cva/react";
import { Check, Copy, PanelLeft, PanelRight } from "lucide-react";
import { useCopy } from "../hooks/use-copy";
import { IconAction } from "./icon-action";
import { Button } from "./ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

const LeftIcon = tw(PanelLeft, "size-3.5", {
  variants: { $closed: "opacity-65" },
});

const RightIcon = tw(PanelRight, "size-3.5", {
  variants: { $closed: "opacity-65" },
});

/**
 * Quiet bottom console strip anchored to the workbench frame.
 */
export const StatusBarFrame = tw.footer`
  flex h-7 shrink-0 items-center gap-3 border-t border-sidebar-border/50
  bg-status-bar px-2.5 font-mono text-[11px] text-status-bar-foreground
`;

export const StatusEnd = tw.div("flex min-w-0 items-center gap-2", {
  variants: { $end: { start: "", end: "ml-auto shrink-0" } },
  defaultVariants: { $end: "start" },
});

export const StatusIdButton = tw(Button)`
  h-5 gap-1 rounded-sm px-1.5 font-mono font-normal text-[11px]
  text-status-bar-foreground/85 hover:bg-status-bar-foreground/10
  hover:text-status-bar-foreground
`;

export type CopyIdProps = {
  readonly text: string;
  readonly label?: string;
  readonly tip?: string;
};

export function CopyId({ text, label, tip }: CopyIdProps) {
  const { result, copy } = useCopy();

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <StatusIdButton variant="ghost" onClick={() => void copy(text)} />
        }
      >
        <span className="tabular-nums">{label ?? text}</span>
        {result === "copied" ? (
          <Check className="size-3 text-status-healthy" aria-hidden />
        ) : (
          <Copy className="size-3 opacity-60" aria-hidden />
        )}
      </TooltipTrigger>
      <TooltipContent>
        {result === "copied"
          ? "Copied"
          : result === "refused"
            ? "Copy refused"
            : (tip ?? "Copy")}
      </TooltipContent>
    </Tooltip>
  );
}

export type PanelFlag = {
  readonly open: boolean;
  readonly toggle: () => void;
};

export type SideToggleProps = {
  readonly label: string;
  readonly flag: PanelFlag;
  readonly right?: true;
};

export const SideToggle = ({ label, flag, right }: SideToggleProps) => (
  <IconAction
    label={`${flag.open ? "Hide" : "Show"} the ${label}`}
    aria-pressed={flag.open}
    className="size-5 text-status-bar-foreground hover:bg-status-bar-foreground/10 hover:text-status-bar-foreground"
    onClick={flag.toggle}
  >
    {right ? (
      <RightIcon $closed={!flag.open} />
    ) : (
      <LeftIcon $closed={!flag.open} />
    )}
  </IconAction>
);

export type LayoutControlsProps = {
  readonly primary: PanelFlag | null;
  readonly secondary: PanelFlag | null;
  readonly onReset: () => void;
  readonly resetTip?: string;
};

export const LayoutControls = ({
  primary,
  secondary,
  onReset,
  resetTip,
}: LayoutControlsProps) => (
  <>
    {(primary || secondary) && (
      <Tooltip>
        <TooltipTrigger
          render={
            <StatusIdButton
              variant="ghost"
              className="font-sans text-xs"
              onClick={onReset}
            />
          }
        >
          Reset layout
        </TooltipTrigger>
        <TooltipContent>{resetTip ?? "Back to default layout"}</TooltipContent>
      </Tooltip>
    )}
    {primary && <SideToggle label="primary side bar" flag={primary} />}
    {secondary && (
      <SideToggle label="secondary side bar" flag={secondary} right />
    )}
  </>
);
