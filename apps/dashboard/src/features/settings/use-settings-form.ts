import type { Settings } from "@renkonos/core";
import { useForm } from "@tanstack/react-form";
import { useRouter } from "@tanstack/react-router";
import { toast } from "sonner";
import { updateSettings } from "~/server/services";

export function useSettingsForm(settings: Settings) {
  const router = useRouter();
  const form = useForm({
    defaultValues: settings,
    onSubmit: async ({ value }) => {
      try {
        const result = await updateSettings({ data: value });
        if (!result.ok) {
          toast.error(result.error.message);
          return;
        }
        await router.invalidate();
        // Mark the newly persisted state as the clean baseline.
        form.reset(value);
        toast.success("Settings updated successfully");
      } catch (error) {
        toast.error("Failed to update settings");
        console.error(error);
      }
    },
  });
  return form;
}

export type SettingsFormApi = ReturnType<typeof useSettingsForm>;
