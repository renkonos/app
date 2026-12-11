import type { LlmProvider, Workspace } from "@renkonos/core";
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
import { updateWorkspace } from "~/server/services/workspaces";
import { formValuesToUpdateInput, workspaceToFormValues } from "./form-schema";
import { useWorkspaceForm } from "./use-workspace-form";
import { WorkspaceFormFields } from "./workspace-form-fields";

type WorkspaceEditDialogProps = {
  workspace: Workspace | null;
  onOpenChange: (open: boolean) => void;
  onSaved?: (workspace: Workspace) => void;
  llmModels: LlmModelDto[];
  defaultEmbeddingProvider: LlmProvider;
};

export function WorkspaceEditDialog({
  workspace,
  onOpenChange,
  onSaved,
  llmModels,
  defaultEmbeddingProvider,
}: WorkspaceEditDialogProps) {
  const form = useWorkspaceForm({
    defaultValues: workspace ? workspaceToFormValues(workspace) : undefined,
    onSubmit: async (values) => {
      if (!workspace) return;
      try {
        const updated = await updateWorkspace({
          data: formValuesToUpdateInput(workspace.id, values),
        });
        toast.success("Workspace saved");
        onSaved?.(updated);
        onOpenChange(false);
      } catch (e) {
        toast.error(
          e instanceof Error ? e.message : "Failed to save workspace",
        );
      }
    },
  });

  return (
    <Dialog
      open={workspace !== null}
      onOpenChange={(next) => {
        if (!next) form.reset();
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit workspace</DialogTitle>
          <DialogDescription>
            {workspace ? (
              <>
                Id <span className="font-mono">{workspace.id.slice(0, 8)}</span>{" "}
                does not change.
              </>
            ) : null}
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
            idPrefix={`workspace-edit-${workspace?.id ?? "_"}`}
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
                  Save
                </Button>
              )}
            </form.Subscribe>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
