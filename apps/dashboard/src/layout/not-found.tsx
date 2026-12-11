import { Button } from "@renkonos/ui";
import { Link } from "@tanstack/react-router";

/** Router-level 404. Operational, not apologetic: says what's missing and where to go. */
export const NotFound = () => (
  <div className="flex min-h-svh flex-col items-center justify-center gap-4 p-8 text-center">
    <p className="font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
      404
    </p>
    <h1 className="font-display text-3xl font-medium tracking-tight">
      No such page
    </h1>
    <p className="max-w-prose text-sm text-muted-foreground">
      That address doesn't match anything in this console. It may have moved, or
      the workspace it belonged to may be gone.
    </p>
    <Button
      variant="outline"
      nativeButton={false}
      render={<Link to="/">Back to overview</Link>}
    />
  </div>
);
