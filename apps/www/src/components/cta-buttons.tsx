import { Button } from "@renkonos/ui/ui/button";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import {
  AVAILABILITY,
  linkAttributes,
  PRIMARY_CTA,
  SECONDARY_CTA,
} from "../content/cta";

type CtaButtonsProps = {
  align?: "start" | "center";
};

/** Both calls to action, with the availability line under them. */
export const CtaButtons = ({ align = "start" }: CtaButtonsProps) => (
  <div
    className={`flex flex-col gap-3 ${align === "center" ? "items-center text-center" : "items-start"}`}
  >
    <div className="flex flex-wrap items-center gap-3">
      <Button
        render={<a {...linkAttributes(PRIMARY_CTA)} />}
        size="lg"
        nativeButton={false}
      >
        {PRIMARY_CTA.label}
        <ArrowRight data-icon="inline-end" />
      </Button>
      <Button
        render={<a {...linkAttributes(SECONDARY_CTA)} />}
        size="lg"
        variant="ghost"
        nativeButton={false}
      >
        {SECONDARY_CTA.label}
        {SECONDARY_CTA.external ? (
          <ArrowUpRight data-icon="inline-end" className="opacity-60" />
        ) : null}
      </Button>
    </div>
    <p className="max-w-sm text-xs leading-relaxed text-muted-foreground">
      {AVAILABILITY}
    </p>
  </div>
);
