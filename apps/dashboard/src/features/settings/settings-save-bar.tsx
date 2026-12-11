import { Button } from "@renkonos/ui";
import { Loader2, Save } from "lucide-react";
import type { SettingsFormApi } from "./use-settings-form";

type SettingsSaveBarProps = {
  form: SettingsFormApi;
};

/**
 * Sticky bar pinned to the bottom of the scroll container. Only rendered
 * while the form differs from its persisted baseline, so it doubles as the
 * "you have unsaved changes" indicator.
 */
export const SettingsSaveBar = ({ form }: SettingsSaveBarProps) => (
  <form.Subscribe
    selector={(state) =>
      [state.isDefaultValue, state.canSubmit, state.isSubmitting] as const
    }
  >
    {([isDefaultValue, canSubmit, isSubmitting]) =>
      isDefaultValue ? null : (
        <div className="sticky bottom-4 z-10">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/60 bg-background/90 px-4 py-3 shadow-lg backdrop-blur">
            <p className="text-sm text-muted-foreground">
              <span className="font-medium text-foreground">
                Unsaved changes
              </span>{" "}
              — settings apply after saving.
            </p>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={isSubmitting}
                onClick={() => form.reset()}
              >
                Reset
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={!canSubmit || isSubmitting}
              >
                {isSubmitting ? (
                  <>
                    <Loader2
                      className="mr-2 size-4 animate-spin motion-reduce:animate-none"
                      aria-hidden
                    />
                    Saving…
                  </>
                ) : (
                  <>
                    <Save className="mr-2 size-4" aria-hidden />
                    Save changes
                  </>
                )}
              </Button>
            </div>
          </div>
        </div>
      )
    }
  </form.Subscribe>
);
