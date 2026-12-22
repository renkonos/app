import { cn } from "@renkonos/ui";
import { SETTINGS_LABEL_CLASS } from "./settings-styles";

type SettingsRowProps = {
  name: React.ReactNode;
  blurb: string;
  children: React.ReactNode;
};

/**
 * Labeled row inside a settings card: mono uppercase name + blurb on the
 * left, arbitrary field content on the right. Stacks below the xl
 * breakpoint because the app sidebar + settings nav eat the width first.
 * `name` accepts a node (not just a string) so a row can pin a status
 * badge next to its label, e.g. `ProviderSettingsCard`'s live health dot.
 */
export const SettingsRow = ({ name, blurb, children }: SettingsRowProps) => (
  <div className="grid gap-4 py-5 first:pt-0 last:pb-0 xl:grid-cols-[190px_minmax(0,1fr)]">
    <div className="space-y-1">
      <div
        className={cn(
          SETTINGS_LABEL_CLASS,
          "flex items-center gap-2 text-primary",
        )}
      >
        {name}
      </div>
      <p className="text-xs text-muted-foreground">{blurb}</p>
    </div>
    {children}
  </div>
);
