import { err, fromPromise, ok, type ResultAsync } from "@onrails/result";
import { z } from "zod";

/** JSON response helper shared by the dashboard's API route handlers. */
export const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

/**
 * Parses + validates a JSON request body at the HTTP boundary.
 *
 * Returns the schema's output on success, or a ready-to-return 400
 * `Response` on the error track:
 *  - unparseable JSON → `{ error: "invalid_json" }`
 *  - schema mismatch  → `{ error: "invalid_body", expected }` where
 *    `expected` is derived from the Zod issue list rather than a
 *    hand-written shape string.
 */
export const parseJsonBody = <Schema extends z.ZodType>(
  request: Request,
  schema: Schema,
): ResultAsync<z.output<Schema>, Response> =>
  fromPromise(request.json() as Promise<unknown>, () =>
    json(400, { error: "invalid_json" }),
  ).andThen((raw) => {
    const parsed = schema.safeParse(raw);
    return !parsed.success
      ? err<z.output<Schema>, Response>(
          json(400, {
            error: "invalid_body",
            expected: z.prettifyError(parsed.error),
          }),
        )
      : ok<z.output<Schema>, Response>(parsed.data);
  });
