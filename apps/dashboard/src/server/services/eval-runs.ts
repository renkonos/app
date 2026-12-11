import type { EvalComparison, EvalRun, EvalSuite } from "@renkonos/core";
import { buildEvalComparison, EvalSuiteSchema } from "@renkonos/core";
import { EvalRunRepository } from "@renkonos/storage";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "~/server/middleware/session";
import { unwrapOrThrow } from "./unwrap";

/** Wire-safe eval run — dates as ISO strings for the client. */
export type EvalRunDto = Omit<EvalRun, "createdAt"> & {
  createdAt: string;
};

export type EvalComparisonDto = EvalComparison;

const toDto = (run: EvalRun): EvalRunDto => ({
  ...run,
  createdAt: run.createdAt.toISOString(),
});

const ListInputSchema = z.object({
  suite: EvalSuiteSchema.optional(),
  limit: z.number().int().positive().max(100).optional(),
});

export const listEvalRuns = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: z.input<typeof ListInputSchema>) =>
    ListInputSchema.parse(data),
  )
  .handler(async ({ data }): Promise<EvalRunDto[]> => {
    const repo = new EvalRunRepository();
    const runs = data.suite
      ? unwrapOrThrow(await repo.listBySuite(data.suite, data.limit ?? 40))
      : unwrapOrThrow(await repo.listRecent(data.limit ?? 40));
    return runs.map(toDto);
  });

const GetInputSchema = z.object({
  id: z.uuid(),
});

export const getEvalRun = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: z.input<typeof GetInputSchema>) =>
    GetInputSchema.parse(data),
  )
  .handler(async ({ data }): Promise<EvalRunDto | null> => {
    const repo = new EvalRunRepository();
    const run = unwrapOrThrow(await repo.getById(data.id));
    return run ? toDto(run) : null;
  });

const CompareInputSchema = z.object({
  baselineId: z.uuid(),
  candidateId: z.uuid(),
});

export const compareEvalRuns = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: z.input<typeof CompareInputSchema>) =>
    CompareInputSchema.parse(data),
  )
  .handler(
    async ({
      data,
    }): Promise<
      | {
          baseline: EvalRunDto;
          candidate: EvalRunDto;
          comparison: EvalComparisonDto;
        }
      | { error: string }
    > => {
      const repo = new EvalRunRepository();
      const baseline = unwrapOrThrow(await repo.getById(data.baselineId));
      const candidate = unwrapOrThrow(await repo.getById(data.candidateId));
      if (!baseline || !candidate) {
        return { error: "One or both runs were not found." };
      }
      const comparison = buildEvalComparison(baseline, candidate);
      return "error" in comparison
        ? comparison
        : {
            baseline: toDto(baseline),
            candidate: toDto(candidate),
            comparison,
          };
    },
  );

export type { EvalSuite };
