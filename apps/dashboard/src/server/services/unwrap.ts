import { match, type Result, ResultAsync } from "@onrails/result";

const isTaggedResult = <T, E>(
  result: Result<T, E> | ResultAsync<T, E>,
): result is Result<T, E> =>
  typeof result === "object" &&
  result !== null &&
  "_tag" in result &&
  (result._tag === "Ok" || result._tag === "Err");

const isResultAsyncLike = <T, E>(
  result: Result<T, E> | ResultAsync<T, E>,
): result is ResultAsync<T, E> =>
  result instanceof ResultAsync
    ? true
    : typeof result === "object" &&
      result !== null &&
      "match" in result &&
      "resolve" in result &&
      !isTaggedResult(result);

/**
 * Boundary helper for TanStack Start server functions: collapses a Result or
 * ResultAsync into its value, throwing the error so the framework can map it
 * to an HTTP response. Use only at the server-fn boundary.
 *
 * Uses structural checks instead of `instanceof ResultAsync` so duplicate
 * `@onrails/result` copies in the Vite SSR graph (e.g. dashboard + storage)
 * still unwrap async results correctly.
 */
export function unwrapOrThrow<T, E>(result: Result<T, E>): T;
export function unwrapOrThrow<T, E>(result: ResultAsync<T, E>): Promise<T>;
export function unwrapOrThrow<T, E>(
  result: Result<T, E> | ResultAsync<T, E>,
): T | Promise<T> {
  return isResultAsyncLike(result)
    ? result.match(
        (value) => value,
        (error) => {
          throw error;
        },
      )
    : match(
        result,
        (value) => value,
        (error) => {
          throw error;
        },
      );
}
