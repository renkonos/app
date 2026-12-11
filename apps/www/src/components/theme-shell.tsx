import { DashboardThemeProvider } from "@renkonos/ui/theming";
import type { ReactNode } from "react";
import { SiteHeader } from "./site-header";

type ThemeShellProps = {
  children: ReactNode;
};

/**
 * Single React island root so header color-mode shares DashboardThemeProvider.
 * FOUC script is injected separately in BaseLayout (runs before paint).
 */
export const ThemeShell = ({ children }: ThemeShellProps) => (
  <DashboardThemeProvider>
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <SiteHeader />
      {children}
    </div>
  </DashboardThemeProvider>
);
