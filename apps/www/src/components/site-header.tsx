import { BrandWordmark, RenkonLogo } from "@renkonos/ui/brand";
import { ColorModeSegmentedControl, useColorMode } from "@renkonos/ui/theming";
import { ArrowUpRight } from "lucide-react";
import { linkAttributes, PRIMARY_CTA, SECONDARY_CTA } from "../content/cta";

export const SiteHeader = () => {
  const { colorMode, setColorMode, supportsLight } = useColorMode();

  return (
    <header className="sticky top-0 z-40 border-b border-border/60 bg-background/95 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-6">
        <a href="/" className="flex items-center gap-2.5 text-foreground">
          <RenkonLogo className="size-7" $animate={false} />
          <BrandWordmark className="font-display text-lg font-medium tracking-tight" />
        </a>
        <nav className="flex items-center gap-3 sm:gap-5">
          <a
            href="/docs"
            className="text-sm whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground"
          >
            Docs
          </a>
          <a
            {...linkAttributes(SECONDARY_CTA)}
            className="hidden items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground sm:inline-flex"
          >
            {SECONDARY_CTA.label}
            {SECONDARY_CTA.external ? (
              <ArrowUpRight className="size-3.5 opacity-60" />
            ) : null}
          </a>
          <a
            {...linkAttributes(PRIMARY_CTA)}
            className="text-sm whitespace-nowrap text-foreground transition-colors hover:text-muted-foreground"
          >
            {PRIMARY_CTA.label}
          </a>
          <ColorModeSegmentedControl
            value={colorMode}
            supportsLight={supportsLight}
            onChange={setColorMode}
            showLabels={false}
          />
        </nav>
      </div>
    </header>
  );
};
