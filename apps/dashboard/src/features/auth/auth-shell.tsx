import { BrandWordmark, cn, RenkonLogo } from "@renkonos/ui";
import { AuthBrandPanel } from "./auth-brand-panel";

type AuthBadgeTone = "unclaimed" | "claimed";

type AuthShellProps = {
  title: string;
  description: string;
  badge: string;
  badgeTone: AuthBadgeTone;
  maxWidthClassName?: string;
  children: React.ReactNode;
};

type StatusChipProps = {
  label: string;
  tone: AuthBadgeTone;
};

const StatusChip = ({ label, tone }: StatusChipProps) => (
  <span className="inline-flex items-center gap-2 rounded-full border border-border/50 bg-muted/40 px-3 py-1 font-mono text-[10px] text-muted-foreground uppercase tracking-widest">
    <span
      className={cn(
        "inline-flex size-1.5 rounded-full",
        tone === "unclaimed" ? "bg-status-active" : "bg-status-healthy",
      )}
    />
    {label}
  </span>
);

const MobileWordmark = () => (
  <div className="auth-rise mb-8 flex justify-center lg:hidden">
    <div className="flex items-center gap-3">
      <RenkonLogo className="size-10 text-foreground" aria-hidden />
      <div>
        <BrandWordmark className="font-sans text-lg font-medium tracking-tight" />
        <div className="font-mono text-[10px] text-muted-foreground uppercase tracking-widest">
          Memory console
        </div>
      </div>
    </div>
  </div>
);

/**
 * Shared frame for pre-auth pages (login, setup): ardosia brand panel on the
 * left (desktop), calm cardless form column on the right. Hierarchy and
 * whitespace do the work — no cut-stone tile around the form.
 */
export const AuthShell = ({
  title,
  description,
  badge,
  badgeTone,
  maxWidthClassName = "max-w-100",
  children,
}: AuthShellProps) => (
  <div className="flex min-h-svh bg-card">
    <AuthBrandPanel />
    <div className="flex min-h-svh flex-1 flex-col items-center justify-center bg-card px-6 py-12">
      <div className={cn("w-full", maxWidthClassName)}>
        <MobileWordmark />

        <div className="auth-rise mb-8 flex flex-col gap-3 text-center lg:text-left [animation-delay:90ms]">
          <div className="flex justify-center lg:justify-start">
            <StatusChip label={badge} tone={badgeTone} />
          </div>
          <h1 className="font-display text-3xl text-foreground leading-tight tracking-tight">
            {title}
          </h1>
          <p className="text-muted-foreground text-sm leading-relaxed">
            {description}
          </p>
        </div>

        <div className="auth-rise [animation-delay:180ms]">{children}</div>

        <p className="auth-rise mt-8 text-center font-mono text-[10px] text-muted-foreground/80 uppercase tracking-widest lg:text-left [animation-delay:270ms]">
          Local-first · accounts live in this instance
        </p>
      </div>
    </div>
  </div>
);
