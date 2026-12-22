import { defineFormContainer, type FormStoreOf } from "@re-reduced/form/react";
import type { BatchIngestItemResult } from "~/server/services";

/** Shared shape of the URL-batch, GitHub-subpath and git-clone enqueue results. */
export type EnqueueResult =
  | { ok: true; results: BatchIngestItemResult[] }
  | { ok: false; error: { message: string } };

type BatchFormValues = {
  pasted: string;
  repoUrl: string;
  artifactId: string | null;
  selected: ReadonlySet<string>;
  extractGraph: boolean;
  excludeGlobs: string;
};

type EnqueueState = {
  results: BatchIngestItemResult[] | null;
  enqueueError: string | null;
};

const DEFAULT_VALUES: BatchFormValues = {
  pasted: "",
  repoUrl: "",
  artifactId: null,
  selected: new Set(),
  extractGraph: false,
  excludeGlobs: "",
};

const NOT_ENQUEUED: EnqueueState = { results: null, enqueueError: null };

/** Batch ingestion form. The enqueue calls stay in TanStack Query mutations. */
export const batchForm = defineFormContainer("batch-ingestion-form", {
  defaultValues: DEFAULT_VALUES,
  state: NOT_ENQUEUED,
  actions: (on) => ({
    // Results and error always change together, so neither can go stale.
    enqueueSettled: on<EnqueueResult>((_s, result) =>
      result.ok
        ? { results: result.results, enqueueError: null }
        : { results: null, enqueueError: result.error.message },
    ),
  }),
});

export type BatchFormStore = FormStoreOf<typeof batchForm>;

export const toggleUrl = (
  selected: ReadonlySet<string>,
  url: string,
): ReadonlySet<string> =>
  selected.has(url)
    ? new Set([...selected].filter((item) => item !== url))
    : new Set([...selected, url]);
