import type { LlmProvider } from "@renkonos/core";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@renkonos/ui";
import { toast } from "sonner";
import type { LlmModelDto } from "~/server/services";
import { createWorkspace } from "~/server/services/workspaces";
import { formValuesToCreateInput } from "./form-schema";
import { useWorkspaceForm } from "./use-workspace-form";
import { WorkspaceFormFields } from "./workspace-form-fields";

type WorkspaceCreateDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (workspaceId: string) => void;
  llmModels: LlmModelDto[];
  defaultEmbeddingProvider: LlmProvider;
};

export function WorkspaceCreateDialog({
  open,
  onOpenChange,
  onCreated,
  llmModels,
  defaultEmbeddingProvider,
}: WorkspaceCreateDialogProps) {
  const form = useWorkspaceForm({
    onSubmit: async (values) => {
      try {
        const created = await createWorkspace({
          data: formValuesToCreateInput(values),
        });
        toast.success(`Created workspace: ${created.name}`);
        onCreated(created.id);
        form.reset();
        onOpenChange(false);
      } catch (e) {
        toast.error(
          e instanceof Error ? e.message : "Failed to create workspace",
        );
      }
    },
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) form.reset();
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New workspace</DialogTitle>
          <DialogDescription>
            All fields except name are optional and can be edited later.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void form.handleSubmit();
          }}
        >
          <WorkspaceFormFields
            form={form}
            idPrefix="workspace-create"
            llmModels={llmModels}
            defaultEmbeddingProvider={defaultEmbeddingProvider}
          />
          <DialogFooter className="mt-6">
            <form.Subscribe
              selector={(s) => ({
                canSubmit: s.canSubmit,
                isSubmitting: s.isSubmitting,
                name: s.values.name.trim(),
              })}
            >
              {(state) => (
                <Button
                  type="submit"
                  disabled={
                    !state.canSubmit ||
                    state.isSubmitting ||
                    state.name.length === 0
                  }
                >
                  Create and switch
                </Button>
              )}
            </form.Subscribe>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
