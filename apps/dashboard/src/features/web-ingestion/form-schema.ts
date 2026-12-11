import { InferenceProviderSchema } from "@renkonos/core";
import { z } from "zod";

/**
 * Empty-string-tolerant numeric coercion: a left-blank "Advanced" override
 * should mean "use the service default", not "fail validation". Returns
 * `undefined` for empty/whitespace input; otherwise validates as a positive
 * integer.
 */
const optionalPositiveInt = z
  .union([z.string(), z.number()])
  .optional()
  .transform((v, ctx) => {
    if (v === undefined || v === null) return undefined;
    if (typeof v === "string") {
      if (v.trim() === "") return undefined;
      const n = Number(v);
      if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Must be a positive integer",
        });
        return z.NEVER;
      }
      return n;
    }
    if (!Number.isFinite(v) || !Number.isInteger(v) || v <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Must be a positive integer",
      });
      return z.NEVER;
    }
    return v;
  });

export const ingestionSchema = z
  .object({
    url: z.string().url("Please enter a valid URL"),
    title: z.string().optional(),
    extractGraph: z.boolean(),
    /** Per-ingest pipeline overrides — empty means "use service default". */
    chunkSize: optionalPositiveInt,
    chunkOverlap: optionalPositiveInt,
    embeddingProvider: InferenceProviderSchema.optional(),
    embeddingModel: z.string().optional(),
  })
  .superRefine((value, ctx) => {
    if (
      value.chunkSize !== undefined &&
      value.chunkOverlap !== undefined &&
      value.chunkOverlap >= value.chunkSize
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["chunkOverlap"],
        message: "Overlap must be smaller than chunk size",
      });
    }
  });

export type IngestionFormValues = z.infer<typeof ingestionSchema>;

type ValidateIngestionInput = {
  value: IngestionFormValues;
};

type IngestionValidationErrors = {
  fields: Partial<Record<keyof IngestionFormValues, string>>;
};

export function validateIngestion({
  value,
}: ValidateIngestionInput): IngestionValidationErrors | undefined {
  const result = ingestionSchema.safeParse(value);
  if (result.success) return undefined;
  const fields: Partial<Record<keyof IngestionFormValues, string>> = {};
  for (const issue of result.error.issues) {
    const key = issue.path[0] as keyof IngestionFormValues;
    if (key !== undefined) {
      fields[key] = issue.message;
    }
  }
  return { fields };
}
