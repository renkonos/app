import type {
  BatchIngestWebResult,
  EnqueueIngestWebResult,
  UploadArtifactsResult,
} from "~/server/services/dto";

/**
 * TanStack Start list server fns can deserialize to `undefined` on the
 * client even when the handler returns an array. Normalize at loader and
 * queryFn boundaries only — leaf components should receive plain `T[]`.
 */
export type ServerListWire<T> = T[] | undefined | null;

export type PaginatedList<T> = { items: T[]; total: number };

export type ServerPaginatedWire<T> = PaginatedList<T> | undefined | null;

/** Non-list server fn payloads that may deserialize as undefined on the client. */
export type ServerValueWire<T> = T | undefined | null;

type MiddlewareWire<T> = {
  result?: T;
  error?: unknown;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object";

const isMiddlewareEnvelope = (wire: Record<string, unknown>): boolean =>
  Object.keys(wire).every((key) => key === "error" || key === "result");

/**
 * A leaked middleware `{ error }` envelope: carries an error payload and
 * nothing but wire keys. Domain failure payloads (`{ ok: false, error }`)
 * carry their own discriminant and never look like this.
 */
const isMiddlewareErrorWire = (wire: Record<string, unknown>): boolean =>
  "error" in wire && wire.error !== undefined && isMiddlewareEnvelope(wire);

/**
 * A leaked middleware success is `{ result }` and nothing else. Domain
 * payloads also use `result` (a succeeded ingestion job), and peeling those
 * drops `kind`, so the batch bar never leaves 0/N.
 */
const isMiddlewareResultWire = (wire: Record<string, unknown>): boolean =>
  "result" in wire && wire.result !== undefined && isMiddlewareEnvelope(wire);

/** Peel TanStack middleware `{ result, error }` wrappers when they leak to the client. */
export function unwrapServerFnWire<T>(wire: unknown): T | undefined {
  if (wire == null) return undefined;
  if (!isRecord(wire)) return wire as T;
  if (isMiddlewareResultWire(wire)) {
    return wire.result as T;
  }
  if (isMiddlewareErrorWire(wire)) {
    console.warn(
      "[server-fn] wire carried an error payload; falling back",
      wire.error,
    );
    return undefined;
  }
  return wire as T;
}

/**
 * Client-only failure synthesized when a server fn deserializes to nothing.
 * Never emitted by the server, so it lives here — outside the server dto
 * union — as a client-side extension.
 */
export type EnqueueEmptyResponseError = {
  ok: false;
  error: { code: "enqueue_empty_response"; message: string };
};

export type EnqueueIngestWebClientResult =
  | EnqueueIngestWebResult
  | EnqueueEmptyResponseError;

export type BatchIngestWebClientResult =
  | BatchIngestWebResult
  | EnqueueEmptyResponseError;

export type UploadArtifactsClientResult =
  | UploadArtifactsResult
  | EnqueueEmptyResponseError;

const ENQUEUE_EMPTY_RESPONSE: EnqueueEmptyResponseError = {
  ok: false,
  error: {
    code: "enqueue_empty_response",
    message:
      "Enqueue returned no payload from the server. Reload the page and try again.",
  },
};

function normalizeEnqueuePayload(wire: unknown): EnqueueIngestWebResult | null {
  const payload = unwrapServerFnWire<unknown>(wire);
  if (payload == null || !isRecord(payload)) return null;
  return "ok" in payload ? (payload as EnqueueIngestWebResult) : null;
}

export async function fetchServerValue<T>(
  call: () => Promise<ServerValueWire<T> | MiddlewareWire<T>>,
  fallback: T,
): Promise<T> {
  const value = unwrapServerFnWire<T>(await call());
  return value ?? fallback;
}

/** Normalize enqueue wire payloads before reading discriminant `ok`. */
export async function fetchEnqueueIngestWebResult(
  call: () => Promise<
    | ServerValueWire<EnqueueIngestWebResult>
    | MiddlewareWire<EnqueueIngestWebResult>
  >,
): Promise<EnqueueIngestWebClientResult> {
  const normalized = normalizeEnqueuePayload(await call());
  return normalized ?? ENQUEUE_EMPTY_RESPONSE;
}

export async function fetchServerList<T>(
  call: () => Promise<ServerListWire<T> | MiddlewareWire<T[]>>,
): Promise<T[]> {
  const value = unwrapServerFnWire<T[]>(await call());
  return Array.isArray(value) ? value : [];
}

export async function fetchServerPaginated<T>(
  call: () => Promise<
    ServerPaginatedWire<T> | MiddlewareWire<PaginatedList<T>>
  >,
): Promise<PaginatedList<T>> {
  const value = unwrapServerFnWire<PaginatedList<T>>(await call());
  return value && Array.isArray(value.items) && typeof value.total === "number"
    ? value
    : { items: [], total: 0 };
}
