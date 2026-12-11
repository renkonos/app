import { BrandWordmark, RenkonLogo } from "@renkonos/ui";
/**
 * Desktop-only brand panel beside the auth form. Deep ardosia slab with a
 * diagonal cut — darker than the form column so the split reads clearly.
 */
export const AuthBrandPanel = () => (
  <div
    className="relative hidden w-[48%] shrink-0 overflow-hidden bg-sidebar lg:block"
    style={{ clipPath: "polygon(0 0, 100% 0, 85% 100%, 0 100%)" }}
  >
    <div
      aria-hidden
      className="ardosia-slab ardosia-slab-deep absolute inset-0"
    >
      <div className="ardosia-planes absolute inset-0" />
      <div className="ardosia-grit absolute inset-0" />
      <div className="ardosia-flecks absolute inset-0" />
      <div className="ardosia-rake absolute inset-0" />
      <div className="ardosia-veins absolute inset-0" />
      <div className="ardosia-shade absolute inset-0" />
    </div>

    <div className="absolute inset-0 z-10 flex flex-col justify-between p-10 pr-16">
      <div className="auth-rise flex items-center gap-3">
        <RenkonLogo
          className="size-11 text-foreground drop-shadow-[0_1px_2px_oklch(0_0_0/0.5)]"
          aria-hidden
        />
        <div>
          <BrandWordmark className="font-sans text-lg font-medium tracking-tight" />
          <div className="font-mono text-[10px] text-muted-foreground uppercase tracking-widest">
            Memory console
          </div>
        </div>
      </div>

      <div className="auth-rise relative max-w-md pb-10 [animation-delay:120ms]">
        <h2 className="font-display text-3xl text-foreground leading-[1.15] tracking-tight drop-shadow-[0_1px_1px_oklch(0_0_0/0.35)] xl:text-4xl">
          A quiet desk for agent memory.
        </h2>
        <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
          Index sources, walk the graph, and keep what the model used — on this
          instance.
        </p>
      </div>
    </div>
  </div>
);
