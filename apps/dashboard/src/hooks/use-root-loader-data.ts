import { getRouteApi } from "@tanstack/react-router";

const rootRouteApi = getRouteApi("__root__");

/**
 * Reads the root route's loader data (workspaces, settings, llmModels).
 * Use this from layout-level components that don't have a leaf route in
 * scope but still need globally-loaded data such as the model catalog.
 */
export const useRootLoaderData = () => rootRouteApi.useLoaderData();
