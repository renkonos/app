import { useForm } from "@tanstack/react-form";
import {
  EVAL_RUN_FORM_DEFAULTS,
  type EvalRunFormValues,
  validateEvalRunForm,
} from "./eval-run-form-schema";

export const useEvalRunForm = (
  onSubmit: (values: EvalRunFormValues) => Promise<void> | void,
) =>
  useForm({
    defaultValues: EVAL_RUN_FORM_DEFAULTS,
    validators: { onChange: validateEvalRunForm },
    onSubmit: async ({ value }) => {
      await onSubmit(value);
    },
  });

export type EvalRunFormApi = ReturnType<typeof useEvalRunForm>;
