import { createRouter as createTanStackRouter } from "@tanstack/react-router";
import { NotFound } from "./layout/not-found";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
  const router = createTanStackRouter({
    routeTree,

    scrollRestoration: true,
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
    // Without this every unmatched URL warns on `__root__` instead of
    // rendering; under SSR log-forwarding those warnings compound.
    defaultNotFoundComponent: NotFound,
  });

  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
