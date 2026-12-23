import { useHydrated } from "@tanstack/react-router";
import { useRootLoaderData } from "~/hooks/use-root-loader-data";
import { browserViewer, type Viewer } from "~/lib/viewer";

/**
 * Locale, time zone and clock for text that depends on them. Hydration reuses
 * the values of the server render, so both sides produce the same text. After
 * that, the browser's own values apply.
 */
export const useViewer = (): Viewer => {
  const { viewer } = useRootLoaderData();
  return useHydrated() ? browserViewer() : viewer;
};
