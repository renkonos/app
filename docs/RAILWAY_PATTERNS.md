# Railway Patterns

RenkonOS uses the `@onrails/*` family of packages — `@onrails/result`,
`@onrails/maybe`, `@onrails/pattern` — together with their workflow
builder `Railway`. Each tool has a job; the rules below say which to
reach for and which to leave alone.

## Roles

- **`@onrails/result`** — `Result<T, E>` / `ResultAsync<T, E>` for
  recoverable success/failure across business and IO boundaries.
  Tagged unions (`_tag: "Ok" | "Err"`) with shared prototype methods
  (`.map`, `.flatMap`, `.andThen`, `.recover`, `.match`, `.unwrapOr`)
  as well as dual-form functions (`isOk`, `isErr`, `map`, `flatMap`,
  `match`). Deserialized plain `ResultData` is lifted back with
  `Result.from(data)`. `ResultAsync` is fluent.
- **`@onrails/maybe`** — `Maybe<T>` (`_tag: "Some" | "None"`) for
  expected absence, never failure. Imported as bare functions
  (`fromNullable`, `mapMaybe`, `flatMapMaybe`, `compactMap`, `optional`,
  `match`, `isSome`, `isNone`). Branch with `match(m, { some, none })`,
  not `matchTag`. Lift to `Result` at the boundary via `toResult` from
  `@onrails/maybe/interop`.
- **`@onrails/pattern`** — exhaustive branching over tagged unions and
  finite states (`match`, `when`, `matchTag`, `assertNever`). Ships
  `match(...).returnType<R>()` for accumulator-locked builders and
  `.withOneOf([p1, p2], h)` / `.withEither(p1, p2, h)` for multi-pattern
  cases.
- **`@onrails/result/railway`** — `Railway.*` workflow builder that
  carries a typed named context through 4+ steps with mixed sync/async
  boundaries, nullable-DB narrowing, and parallel branches.

## Sync vs async cheat sheet

| Need | Sync `Result` | `ResultAsync` |
|------|---------------|---------------|
| Create | `ok(value)` / `err(error)` | `okAsync(value)` / `errAsync(error)` |
| Check | `isOk(r)` / `isErr(r)` | `await ra.isOk()` or `isOk(await ra)` |
| Map | `map(r, fn)` / `r.map(fn)` | `ra.map(fn)` |
| Bind | `flatMap(r, fn)` / `r.flatMap(fn)` | `ra.flatMap(fn)` / `ra.andThen(fn)` |
| Match | `match(r, onOk, onErr)` / `r.match(...)` | `await ra.match(onOk, onErr)` |
| Lift sync to async | `fromResult(r)` | n/a |
| Lift `() => Promise<Result>` | n/a | `fromAsync(namedFn)` |
| Validate then async IO | n/a | `asyncAfter(trySync(() => ...), asyncFn)` |
| Throwing sync (eager) | `trySync(() => ...)` | n/a |
| Throwing sync (reusable) | `fromThrowable(fn, onThrow)` | n/a |
| Combine sync (tuple) | `combineTuple([a, b])` | n/a |
| Combine async | n/a | `sequenceTupleAsync([ra, rb])` or `parallelTupleAsync([ra, rb])` |
| Sequential async, keep going | n/a | `traverseSeq` / `foldSeq` |
| Promise boundary | n/a | `tryAsync(promise)` or `tryAsync(() => promise)` |
| Sync do-notation | `tryGen(() => { const x = yieldResult(r); ... })` | n/a |
| Test assert ok | `unwrapOk(r)` | `unwrapOk(await ra)` |

## Default shape

```ts
import { compactMap, fromNullable, match } from "@onrails/maybe";
import { toResult } from "@onrails/maybe/interop";
import { matchResult, tryAsync } from "@onrails/result";

function loadThing(id: string): ResultAsync<Thing, Error> {
  return tryAsync(dbLoad(id))
    .andThen((row) =>
      fromResult(
        toResult(fromNullable(row), () => new Error(`Thing ${id} not found`)),
      ),
    );
}
```

For dense ETL workflows (4+ named steps, mixed sync/async, nullable
narrowing) reach for `Railway.*` instead — see below.

## Rules

- Keep throws inside `tryAsync(...)` / `trySync(...)` only at external
  boundaries (DB, HTTP, JSON, Zod parse).
- Convert nullable repo reads to `Maybe` first, then to `Result` when
  absence should fail the chain (`toResult(maybe, () => new Error(...))`).
- Use `Maybe` for polling, optional relationships, cache miss,
  not-found-as-normal.
- Use `match(...).with(...).exhaustive()` for owned domain unions
  (job status, job kind, provider, message role, tool state).
- Use `match(...).with(...).otherwise(...)` only for external/open
  unions where fallback rendering is intentional.
- Do not use `match` for simple null checks or generic boolean guards
  — `isNone(m) && throw` or a regular `if` reads better.
- Do not encode errors as `none()` — preserve error cause with
  `Result`.
- For sync `Result` chains > 2 binds, prefer
  `tryGen(() => { const x = yieldResult(r); ... })` over nested
  `flatMapResult` (see [SKILL: railway-do-notation](../../onrails/.claude/skills/railway-do-notation/SKILL.md)).
- Do not use `tryGen` for async logic — sentinels don't survive `await`.

## Boundary pattern

Repository validate-then-IO via `asyncAfter`:

```ts
import { asyncAfter, tryAsync, trySync } from "@onrails/result";

create(artifact: Artifact): ResultAsync<void, Error> {
  return asyncAfter(
    // Sync validation boundary. Schema throws → normalized to Error by default.
    trySync(() => ArtifactSchema.parse(artifact)),
    // Async IO boundary. Promise rejection → Err(Error).
    (validated) =>
      tryAsync(
        getDb()
          .insert(artifacts)
          .values(validated)
          .then(() => undefined),
      ),
  );
}
```

## Railway workflow pattern

Use `Railway.*` when the function is an ETL-shaped workflow with
named steps:

```ts
import { Railway } from "@onrails/result/railway";

function getNeighborhood(
  entityId: string,
  profileId: string,
): ResultAsync<Neighborhood, Error> {
  return Railway.fromAsync("entityRow", () =>
    entityRepo.findById(entityId, profileId),
  )
    // `.require` narrows nullable repo output → required value or Err.
    .require("entity", "entityRow", () => new Error(`Entity not found: ${entityId}`))
    .fromAsync("relations", () => relationRepo.findAllForEntity(entityId, profileId))
    .fromAsync("hydrated", ({ relations }) => hydrateNeighbors(relations))
    .select(({ entity, hydrated }) => ({ entity, relations: hydrated }));
}
```

Reach for `Railway` when the function:

- has 4+ named steps,
- crosses sync and async boundaries,
- needs `.require` for nullable DB output,
- has independent async branches that should run in parallel
  (`.parallel({ a: ..., b: ... })`),
- carries earlier bindings into later steps and would otherwise
  nest closures.

Stay low-level (`asyncAfter`, `.flatMap`) when the function has one
or two steps. The workflow builder is overhead for simple repo methods.

## State machine pattern

Use `@onrails/pattern`'s `match` for closed domain dispatch:

```ts
import { match } from "@onrails/pattern";

const next = match(job)
  .with({ status: "queued" }, () => "wait" as const)
  .with({ status: "running" }, () => "wait" as const)
  .with({ status: "succeeded" }, () => "done" as const)
  .with({ status: "failed" }, () => "fail" as const)
  .with({ status: "canceled" }, () => "fail" as const)
  .exhaustive();
```

For grouped patterns sharing one handler, use `.withOneOf` (or
`.withEither` for the two-pattern case):

```ts
import { match } from "@onrails/pattern";

const next = match(job)
  .withOneOf([{ status: "queued" }, { status: "running" }], () => "wait" as const)
  .with({ status: "succeeded" }, () => "done" as const)
  .withOneOf([{ status: "failed" }, { status: "canceled" }], () => "fail" as const)
  .exhaustive();
```

For tagged unions in `_tag` shape (`Result`, `Maybe`, domain ADTs)
use `matchTag` from `@onrails/pattern/tag`:

```ts
import { matchTag } from "@onrails/pattern/tag";

const label = <T, E>(r: Result<T, E>) =>
  matchTag(r, {
    Ok: (ok) => `ok: ${ok.value}`,
    Err: (e) => `err: ${e.error}`,
  });
```

Lock the result type with `.returnType<R>()` when branch inference
widens to a union narrower than the slot the match feeds into (e.g.
`ReactNode`):

```ts
return match(part)
  .returnType<ReactNode>()
  .with({ type: "text" }, (p) => <Text>{p.text}</Text>)
  .with({ type: "image" }, (p) => <Image src={p.src} />)
  .otherwise(() => null);
```

## When NOT to use match

- Two-branch boolean checks — `if (x === "error" || x === "filter") return "failed"` reads better.
- Nullable guards — `isNone(m)` or `if (!value)` is clearer than `match` with `otherwise`.
- Single-bind sync `Result` chains — `mapResult(r, fn)` or `r.flatMap(fn)` is shorter.
- Side-effect-only handlers in tests where loud failure matters — `if (isNone(m)) throw new Error(...); const x = m.value;` keeps the failure site obvious.

## See also

- [`@onrails/result` README](../../onrails/packages/result/README.md)
- [`@onrails/maybe` README](../../onrails/packages/maybe/README.md)
- [`@onrails/pattern` README](../../onrails/packages/pattern/README.md)
- [`@onrails/pattern` DESIGN](../../onrails/packages/pattern/DESIGN.md) — narrowing semantics + non-goals
- [Skill: railway-do-notation](../../onrails/.claude/skills/railway-do-notation/SKILL.md) — when to reach for `tryGen`, `Railway.*`, or the lower-level helpers
