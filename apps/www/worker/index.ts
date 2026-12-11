import { matchTag } from "@onrails/pattern";
import { okAsync, type ResultAsync, tryAsync } from "@onrails/result";
import {
  accessPageWithError,
  THANKS_PAGE,
  WAITLIST_ENDPOINT,
} from "../src/content/access";
import {
  parseWaitlistForm,
  type WaitlistEntry,
  type WaitlistSubmission,
} from "./waitlist";

/** The form is two short fields; anything larger is not a person. */
const MAX_BODY_BYTES = 16_384;

const INSERT_ENTRY =
  "INSERT INTO waitlist (email, note) VALUES (?1, ?2) ON CONFLICT (email) DO NOTHING";

const INVALID: WaitlistSubmission = { _tag: "Invalid" };

const seeOther = (request: Request, path: string): Response =>
  Response.redirect(new URL(path, request.url).href, 303);

const isOversized = (request: Request): boolean =>
  Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES;

const readSubmission = (
  request: Request,
): ResultAsync<WaitlistSubmission, never> =>
  tryAsync(() => request.formData())
    .map(parseWaitlistForm)
    .recover(() => okAsync(INVALID));

const saveEntry = (
  db: D1Database,
  entry: WaitlistEntry,
): ResultAsync<D1Result, Error> =>
  tryAsync(() =>
    db
      .prepare(INSERT_ENTRY)
      .bind(entry.email, entry.note ?? null)
      .run(),
  );

/** Where the browser lands; a repeat email still lands on the thanks page. */
const destination =
  (db: D1Database) =>
  (submission: WaitlistSubmission): ResultAsync<string, Error> =>
    matchTag(submission, {
      Entry: ({ entry }) => saveEntry(db, entry).map(() => THANKS_PAGE),
      Invalid: () => okAsync(accessPageWithError("invalid")),
      Bot: () => okAsync(THANKS_PAGE),
    });

const joinWaitlist = (request: Request, env: Env): Promise<Response> =>
  readSubmission(request)
    .andThen(destination(env.WAITLIST))
    .tapErr((error) => console.error("waitlist insert failed", error))
    .unwrapOr(accessPageWithError("unavailable"))
    .then((path) => seeOther(request, path));

export default {
  fetch: (request, env) => {
    if (new URL(request.url).pathname !== WAITLIST_ENDPOINT) {
      return new Response("Not found", { status: 404 });
    }
    if (request.method !== "POST") {
      return new Response("Method not allowed", {
        status: 405,
        headers: { Allow: "POST" },
      });
    }
    if (isOversized(request)) {
      return seeOther(request, accessPageWithError("invalid"));
    }
    return joinWaitlist(request, env);
  },
} satisfies ExportedHandler<Env>;
