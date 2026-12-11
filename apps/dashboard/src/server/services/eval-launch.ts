import {
  EvalLaunchOptionsSchema,
  EvalTargetEnvSchema,
  RecordedEvalSuiteSchema,
} from "@renkonos/core";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "~/server/middleware/session";
import {
  cancelEvalChild,
  collectTargetEnvWarnings,
  type EvalCapability,
  type EvalRunnerSnapshot,
  getEvalCapability,
  getEvalChildProgress,
  type StartEvalOutcome,
  startEvalChild,
} from "./eval-runner";

export type { EvalCapability, EvalRunnerSnapshot, StartEvalOutcome };

export const getEvalRunCapability = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async (): Promise<EvalCapability> => getEvalCapability());

const PreviewWarningsInputSchema = z.object({
  targetEnv: EvalTargetEnvSchema,
});

export const previewEvalTargetEnvWarnings = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: z.input<typeof PreviewWarningsInputSchema>) =>
    PreviewWarningsInputSchema.parse(data),
  )
  .handler(
    async ({ data }): Promise<string[]> =>
      collectTargetEnvWarnings(data.targetEnv),
  );

const StartInputSchema = EvalLaunchOptionsSchema.extend({
  suite: RecordedEvalSuiteSchema,
  confirmProd: z.boolean().optional(),
}).strict();

export const startEvalRun = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: z.input<typeof StartInputSchema>) =>
    StartInputSchema.parse(data),
  )
  .handler(async ({ data }): Promise<StartEvalOutcome> => startEvalChild(data));

const ProgressInputSchema = z.object({
  id: z.uuid().optional(),
});

export const getEvalRunProgress = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: z.input<typeof ProgressInputSchema>) =>
    ProgressInputSchema.parse(data),
  )
  .handler(
    async ({ data }): Promise<EvalRunnerSnapshot | null> =>
      getEvalChildProgress(data.id),
  );

const CancelInputSchema = z.object({
  id: z.uuid().optional(),
});

export const cancelEvalRun = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: z.input<typeof CancelInputSchema>) =>
    CancelInputSchema.parse(data),
  )
  .handler(async ({ data }) => cancelEvalChild(data.id));
