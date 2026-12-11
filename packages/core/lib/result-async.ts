export {
  asyncAfter,
  err,
  errAsync,
  fromResult,
  fromThrowable,
  isErr,
  isOk,
  map,
  ok,
  okAsync,
  type Result,
  ResultAsync,
  tryAsync,
  trySync,
  unwrapErr,
  unwrapOk,
} from "@onrails/result";

/**
 * Normalizes unknown thrown values to `Error` for custom mappers.
 * Note: `trySync(fn)` and `tryAsync(promise)` normalize to `Error` by default.
 */
export const toError = (e: unknown): Error =>
  e instanceof Error ? e : new Error(String(e));
