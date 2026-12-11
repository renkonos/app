import type { ResultAsync } from "@onrails/result";
import {
  type EvalJob,
  EvalJobSchema,
  type EvalJobStatus,
  tryAsync,
} from "@renkonos/core";
import { desc, eq } from "drizzle-orm";
import { Repository, withValidated } from "../repo-kit";
import { evalJobs } from "../schema";

type Row = typeof evalJobs.$inferSelect;

const rowToEvalJob = (row: Row): EvalJob => EvalJobSchema.parse(row);

export type InsertEvalJobInput = {
  id: string;
  suite: EvalJob["suite"];
  targetEnv: EvalJob["targetEnv"];
  runDir: string;
  provenanceRunId: string;
  pid?: number | null;
  startedAt?: Date;
};

export type MarkEvalJobTerminalInput = {
  id: string;
  status: Exclude<EvalJobStatus, "running">;
  exitCode?: number | null;
  errorMessage?: string | null;
  finishedAt?: Date;
};

export class EvalJobRepository extends Repository {
  insert(input: InsertEvalJobInput): ResultAsync<void, Error> {
    const now = input.startedAt ?? new Date();
    return withValidated(
      () =>
        EvalJobSchema.parse({
          id: input.id,
          suite: input.suite,
          targetEnv: input.targetEnv,
          status: "running",
          pid: input.pid ?? null,
          runDir: input.runDir,
          provenanceRunId: input.provenanceRunId,
          startedAt: now,
          updatedAt: now,
          finishedAt: null,
          exitCode: null,
          errorMessage: null,
        }),
      (row) =>
        tryAsync(
          this.db
            .insert(evalJobs)
            .values(row)
            .then(() => undefined),
        ),
    );
  }

  setPid(id: string, pid: number): ResultAsync<void, Error> {
    return tryAsync(
      this.db
        .update(evalJobs)
        .set({ pid, updatedAt: new Date() })
        .where(eq(evalJobs.id, id))
        .then(() => undefined),
    );
  }

  heartbeat(id: string): ResultAsync<void, Error> {
    return tryAsync(
      this.db
        .update(evalJobs)
        .set({ updatedAt: new Date() })
        .where(eq(evalJobs.id, id))
        .then(() => undefined),
    );
  }

  markTerminal(input: MarkEvalJobTerminalInput): ResultAsync<void, Error> {
    const finishedAt = input.finishedAt ?? new Date();
    return tryAsync(
      this.db
        .update(evalJobs)
        .set({
          status: input.status,
          exitCode: input.exitCode ?? null,
          errorMessage: input.errorMessage ?? null,
          finishedAt,
          updatedAt: finishedAt,
          pid: null,
        })
        .where(eq(evalJobs.id, input.id))
        .then(() => undefined),
    );
  }

  listRunning(): ResultAsync<EvalJob[], Error> {
    return tryAsync(
      this.db
        .select()
        .from(evalJobs)
        .where(eq(evalJobs.status, "running"))
        .orderBy(desc(evalJobs.updatedAt))
        .then((rows) => rows.map(rowToEvalJob)),
    );
  }

  getById(id: string): ResultAsync<EvalJob | null, Error> {
    return tryAsync(
      this.db
        .select()
        .from(evalJobs)
        .where(eq(evalJobs.id, id))
        .limit(1)
        .then((rows) => {
          const row = rows[0];
          return row ? rowToEvalJob(row) : null;
        }),
    );
  }
}
