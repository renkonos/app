import type { ResultAsync } from "@onrails/result";
import { type QueryTrace, QueryTraceSchema, tryAsync } from "@renkonos/core";
import { and, desc, eq } from "drizzle-orm";
import { Repository, withValidated } from "../repo-kit";
import { queryTraces } from "../schema";

type Row = typeof queryTraces.$inferSelect;

const rowToTrace = (row: Row): QueryTrace => QueryTraceSchema.parse(row);

export type InsertQueryTraceInput = Omit<QueryTrace, "id" | "createdAt"> & {
  id?: string;
};

export class QueryTraceRepository extends Repository {
  /** Append one trace event. Pure insert — safe to fire detached. */
  insert(event: InsertQueryTraceInput): ResultAsync<void, Error> {
    const id = event.id ?? crypto.randomUUID();
    return withValidated(
      () =>
        QueryTraceSchema.parse({
          ...event,
          id,
          createdAt: new Date(),
        }),
      (row) =>
        tryAsync(
          this.db
            .insert(queryTraces)
            .values(row)
            .then(() => undefined),
        ),
    );
  }

  /** Every event for a trace, newest first — the diagnostic read path. */
  listByTraceId(
    traceId: string,
    workspaceId: string,
    limit = 100,
  ): ResultAsync<QueryTrace[], Error> {
    return tryAsync(
      this.db
        .select()
        .from(queryTraces)
        .where(
          and(
            eq(queryTraces.traceId, traceId),
            eq(queryTraces.workspaceId, workspaceId),
          ),
        )
        .orderBy(desc(queryTraces.createdAt))
        .limit(limit)
        .then((rows) => rows.map(rowToTrace)),
    );
  }
}
