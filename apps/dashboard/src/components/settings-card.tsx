import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@renkonos/ui";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

type SettingsCardProps = {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: ReactNode;
  children: ReactNode;
  contentClassName?: string;
};

/** Shared settings section chrome: bordered card, icon title, optional action. */
export const SettingsCard = ({
  icon: Icon,
  title,
  description,
  action,
  children,
  contentClassName,
}: SettingsCardProps) => (
  <Card className="border-border/50">
    <CardHeader>
      <CardTitle className="flex items-center gap-2">
        <Icon className="size-4 text-primary" aria-hidden />
        {title}
      </CardTitle>
      <CardDescription>{description}</CardDescription>
      {action ? <CardAction>{action}</CardAction> : null}
    </CardHeader>
    <CardContent className={contentClassName}>{children}</CardContent>
  </Card>
);
