import {
  EvalLaunchProviderSchema,
  EvalTargetEnvSchema,
  type LongMemEvalArmSchema,
  LongMemEvalVariantSchema,
  RecordedEvalSuiteSchema,
} from "@renkonos/core";
import { z } from "zod";

/** UI mode: A/B both arms, or a single named arm. */
export const LongmemevalModeSchema = z.enum(["ab", "asOf", "no-asOf"]);
export type LongmemevalMode = z.infer<typeof LongmemevalModeSchema>;

export const evalRunFormSchema = z.object({
  suite: RecordedEvalSuiteSchema,
  targetEnv: EvalTargetEnvSchema,
  embeddingProvider: EvalLaunchProviderSchema,
  embeddingModel: z.string().optional(),
  extractionProvider: EvalLaunchProviderSchema,
  extractionModel: z.string().optional(),
  answerModel: z.string().optional(),
  judgeModel: z.string().optional(),
  concurrency: z.number().int().positive().max(64),
  forceTargetEnv: z.boolean(),
  longmemevalVariant: LongMemEvalVariantSchema,
  longmemevalMode: LongmemevalModeSchema,
});

export type EvalRunFormValues = z.infer<typeof evalRunFormSchema>;

export const EVAL_RUN_FORM_DEFAULTS: EvalRunFormValues = {
  suite: "hotpot",
  targetEnv: "dev",
  embeddingProvider: "ollama",
  embeddingModel: undefined,
  extractionProvider: "ollama",
  extractionModel: undefined,
  answerModel: undefined,
  judgeModel: undefined,
  concurrency: 2,
  forceTargetEnv: false,
  // Safe for the committed oracle subset (A/B is blind there).
  longmemevalVariant: "oracle",
  longmemevalMode: "asOf",
};

export const longmemevalArmFromMode = (
  mode: LongmemevalMode,
): z.infer<typeof LongMemEvalArmSchema> | undefined =>
  mode === "ab" ? undefined : mode;

type ValidateEvalRunInput = {
  value: EvalRunFormValues;
};

type EvalRunValidationErrors = {
  fields: Partial<Record<keyof EvalRunFormValues, string>>;
};

export function validateEvalRunForm({
  value,
}: ValidateEvalRunInput): EvalRunValidationErrors | undefined {
  const result = evalRunFormSchema.safeParse(value);
  if (result.success) return undefined;
  const fields: Partial<Record<keyof EvalRunFormValues, string>> = {};
  for (const issue of result.error.issues) {
    const key = issue.path[0] as keyof EvalRunFormValues;
    if (key !== undefined) fields[key] = issue.message;
  }
  return { fields };
}
