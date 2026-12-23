import { expect, it } from "bun:test";
import type { ApiKey } from "@renkonos/core";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { ArtifactTree } from "~/features/artifacts/artifact-tree";
import { ArtifactsRegistry } from "~/features/artifacts/artifacts-registry";
import { DashboardActivityFeed } from "~/features/dashboard/dashboard-activity-feed";
import { ExtractionTimelineChart } from "~/features/dashboard/extraction-timeline-chart";
import { evalModelsFor } from "~/features/evals/eval-model-options";
import { ApiKeysCard } from "~/features/settings/api-keys-card";
import type { Viewer } from "~/lib/viewer";
import { AppStateProvider } from "~/providers/app-state";
import type { LlmModelDto } from "~/server/services";

const now = Date.parse("2026-03-10T14:00:00Z");
const auckland: Viewer = {
  locale: "de-DE",
  timeZone: "Pacific/Auckland",
  now,
};
const newYork: Viewer = {
  locale: "en-US",
  timeZone: "America/New_York",
  now,
};

/** Visible text of the server render, which hydration must reproduce. */
const renderText = async (ui: ReactNode, viewer: Viewer): Promise<string> => {
  const router = createRouter({
    routeTree: createRootRoute({
      loader: () => ({ viewer }),
      component: () => <AppStateProvider>{ui}</AppStateProvider>,
    }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await router.load();
  return renderToString(<RouterProvider router={router} />)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
};

const entity = (name: string, createdAt: string) => ({
  id: crypto.randomUUID(),
  name,
  type: "Tool",
  createdAt,
  updatedAt: createdAt,
});

const feed = (
  <DashboardActivityFeed
    entities={[
      entity("Late", "2026-03-10T12:30:00Z"),
      entity("Early", "2026-03-10T10:30:00Z"),
      entity("Old", "2026-03-05T12:00:00Z"),
    ]}
    relations={[]}
  />
);

const chart = (
  <ExtractionTimelineChart
    timeline={[
      { day: "2026-03-01", count: 1 },
      { day: "2026-03-10", count: 2 },
    ]}
  />
);

const registry = (
  <ArtifactsRegistry
    list={[
      {
        id: "00000000-0000-4000-9000-000000000001",
        title: "Note",
        type: "document",
        storageBytes: 0,
        createdAt: "2026-03-10T12:30:00.000Z",
      },
    ]}
    total={1}
    query=""
    onQueryChange={() => {}}
    currentPage={1}
    pageSize={10}
    onPageChange={() => {}}
  />
);

const apiKey: ApiKey = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "laptop",
  keyPrefix: "rk_abc",
  allowedTools: null,
  createdAt: new Date("2026-03-01T00:00:00Z"),
  lastUsedAt: new Date("2026-03-10T12:30:00Z"),
  revokedAt: null,
};

it.each([
  [
    "activity feed",
    feed,
    auckland,
    /Today Late .* Yesterday Early .* 6\. März Old /,
  ],
  [
    "activity feed",
    feed,
    newYork,
    /Today Late (?!.*Yesterday).* Early .* Mar 5 Old /,
  ],
  ["extraction chart", chart, auckland, /1\. März 10\. März/],
  ["extraction chart", chart, newYork, /Mar 1 Mar 10/],
  ["artifact registry", registry, auckland, /11\.03\.2026/],
  ["artifact registry", registry, newYork, /Mar 10, 2026/],
  [
    "API key",
    <ApiKeysCard key="k" apiKeys={[apiKey]} />,
    auckland,
    /Last used 11\.3\.2026, 01:30:00/,
  ],
  [
    "API key",
    <ApiKeysCard key="k" apiKeys={[apiKey]} />,
    newYork,
    /Last used 3\/10\/2026, 8:30:00/,
  ],
])(
  "renders the %s dates for the viewer, not for the runtime (%#)",
  async (_name, ui, viewer, expected) => {
    expect(await renderText(ui, viewer)).toMatch(expected);
  },
);

const tree = (
  <ArtifactTree
    items={["义务.md", "丹参.md"].map((title) => ({
      id: title,
      title,
      type: "document",
      repo: null,
      path: null,
    }))}
    query=""
    onQueryChange={() => {}}
  />
);

const evalModel = (modelId: string): LlmModelDto => ({
  id: modelId,
  provider: "ollama",
  modelId,
  displayName: modelId,
  role: "completion",
  contextLength: null,
  embeddingDim: null,
  toolCalling: true,
  enabled: true,
  isDefault: false,
  metadata: {},
  lastSeenAt: null,
  createdAt: new Date(now),
  updatedAt: new Date(now),
});

// Bun and Chrome sort these two names differently, also in the same locale.
it.each([
  ["artifact tree", () => renderText(tree, newYork)],
  [
    "eval models",
    async () =>
      evalModelsFor(
        [evalModel("义务"), evalModel("丹参")],
        undefined,
        "completion",
      )
        .map((model) => model.modelId)
        .join(" "),
  ],
])(
  "sorts the %s without the collation data of the runtime",
  async (_name, sortedText) => {
    expect(await sortedText()).toMatch(/丹参.* 义务/);
  },
);
