import { useForm } from "@tanstack/react-form";
import {
  emptyWorkspaceFormValues,
  type WorkspaceFormValues,
} from "./form-schema";

type UseWorkspaceFormOptions = {
  defaultValues?: WorkspaceFormValues;
  onSubmit: (values: WorkspaceFormValues) => Promise<void> | void;
};

export const useWorkspaceForm = ({
  defaultValues,
  onSubmit,
}: UseWorkspaceFormOptions) =>
  useForm({
    defaultValues: defaultValues ?? emptyWorkspaceFormValues,
    onSubmit: async ({ value }) => {
      await onSubmit(value);
    },
  });

export type WorkspaceFormApi = ReturnType<typeof useWorkspaceForm>;
