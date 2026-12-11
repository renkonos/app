import type { ResultAsync } from "@onrails/result";
import {
  type EvalRun,
  EvalRunSchema,
  type EvalSuite,
  tryAsync,
} from "@renkonos/core";
import { desc, eq } from "drizzle-orm";
import { Repository, withValidated } from "../repo-kit";
import { evalRuns } from "../schema";

type Row = typeof evalRuns.$inferSelect;

const rowToEvalRun = (row: Row): EvalRun => EvalRunSchema.parse(row);

export type InsertEvalRunInput = Omit<EvalRun, "id" | "createdAt"> & {
  id?: string;
};

export class EvalRunRepository extends Repository {
  /** Record one completed eval run. Pure insert — safe to fire after a run finishes. */
  insert(run: InsertEvalRunInput): ResultAsync<void, Error> {
    const id = run.id ?? crypto.randomUUID();
    return withValidated(
      () => EvalRunSchema.parse({ ...run, id, createdAt: new Date() }),
      (row) =>
        tryAsync(
          this.db
            .insert(evalRuns)
            .values(row)
            .then(() => undefined),
        ),
    );
  }

  /** Most recent runs for a suite, newest first — history + "vs. prior run" reads. */
  listBySuite(suite: EvalSuite, limit = 50): ResultAsync<EvalRun[], Error> {
    return tryAsync(
      this.db
        .select()
        .from(evalRuns)
        .where(eq(evalRuns.suite, suite))
        .orderBy(desc(evalRuns.createdAt))
        .limit(limit)
        .then((rows) => rows.map(rowToEvalRun)),
    );
  }

  /** Newest runs across every suite — dashboard overview. */
  listRecent(limit = 50): ResultAsync<EvalRun[], Error> {
    return tryAsync(
      this.db
        .select()
        .from(evalRuns)
        .orderBy(desc(evalRuns.createdAt))
        .limit(limit)
        .then((rows) => rows.map(rowToEvalRun)),
    );
  }

  getById(id: string): ResultAsync<EvalRun | null, Error> {
    return tryAsync(
      this.db
        .select()
        .from(evalRuns)
        .where(eq(evalRuns.id, id))
        .limit(1)
        .then((rows) => {
          const row = rows[0];
          return row ? rowToEvalRun(row) : null;
        }),
    );
  }
}
