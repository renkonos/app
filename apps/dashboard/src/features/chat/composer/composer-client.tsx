import { ClientOnly } from "@tanstack/react-router";
import { lazy, Suspense } from "react";
import type { ComposerProps } from "./composer";
import { COMPOSER_SURFACE } from "./composer-surface";

/**
 * Lexical 0.49's `@lexical/clipboard` hits a TDZ on `CoreImportExtension`
 * under Vite SSR (`Cannot access 'CoreImportExtension' before initialization`).
 * Keep the editor off the server module graph: load only after hydration.
 */
const ComposerLazy = lazy(() =>
  import("./composer").then((mod) => ({ default: mod.Composer })),
);

type ComposerFallbackProps = {
  placeholder?: string;
};

/** Layout-stable stand-in while Lexical loads on the client. */
const ComposerFallback = ({ placeholder }: ComposerFallbackProps) => (
  <div className={COMPOSER_SURFACE}>
    <div className="px-4 pt-3 pb-2">
      <div className="min-h-10 truncate text-base leading-relaxed text-muted-foreground sm:text-sm">
        {placeholder ?? "Ask RenkonOS anything."}
      </div>
    </div>
    <div className="h-10" />
  </div>
);

/** Client-only Lexical composer — safe to import from SSR routes. */
export function Composer(props: ComposerProps) {
  const fallback = <ComposerFallback placeholder={props.placeholder} />;
  return (
    <ClientOnly fallback={fallback}>
      <Suspense fallback={fallback}>
        <ComposerLazy {...props} />
      </Suspense>
    </ClientOnly>
  );
}
