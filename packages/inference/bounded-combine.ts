import { okAsync, ResultAsync } from "@onrails/result";

/**
 * Like `ResultAsync.combine`, but runs at most `limit` operations at a time
 * instead of firing all of them at once. Order is preserved and the whole
 * thing short-circuits on the first error, matching `combine` semantics.
 *
 * Used to cap the fan-out when embedding a batch against a local model server,
 * where an unbounded `combine` would open one connection per text and can
 * exhaust connections / OOM the server.
 */
export function boundedCombine<I, O>(
  items: readonly I[],
  limit: number,
  fn: (item: I) => ResultAsync<O, Error>,
): ResultAsync<O[], Error> {
  const size = limit > 0 ? limit : items.length || 1;
  const groups: I[][] = [];
  for (let i = 0; i < items.length; i += size) {
    groups.push(items.slice(i, i + size));
  }
  return groups.reduce<ResultAsync<O[], Error>>(
    (acc, group) =>
      acc.andThen((soFar) =>
        ResultAsync.combine(group.map(fn)).map((out) => soFar.concat(out)),
      ),
    okAsync<O[], Error>([]),
  );
}
