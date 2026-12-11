import type {
  Workspace,
  WorkspaceCreateInput,
  WorkspaceUpdateInput,
} from "@renkonos/core";
import {
  DEFAULT_WORKSPACE_TIMEZONE,
  InferenceProviderSchema,
} from "@renkonos/core";
import { z } from "zod";

/**
 * Flat form shape — the discriminated `icon` union from
 * `WorkspaceCreateInputSchema` doesn't map cleanly to one field-per-row UI,
 * so we keep `iconType` + `iconValue` separate and reassemble at submit.
 *
 * `iconType: "none"` lets the user clear an icon on edit; on create it's
 * the default empty state.
 */
export const workspaceFormSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(120),
  description: z.string().trim().max(500).default(""),
  iconType: z.enum(["none", "emoji", "lucide"]).default("none"),
  iconValue: z.string().trim().max(2048).default(""),
  themeId: z.string().trim().max(64).default(""),
  embeddingProvider: InferenceProviderSchema.optional(),
  embeddingModel: z.string().trim().default(""),
  /** Empty means the UTC default; the column itself is never null. */
  timezone: z.string().trim().max(64).default(""),
});

export type WorkspaceFormValues = z.infer<typeof workspaceFormSchema>;

export const emptyWorkspaceFormValues: WorkspaceFormValues = {
  name: "",
  description: "",
  iconType: "none",
  iconValue: "",
  themeId: "",
  embeddingProvider: undefined,
  embeddingModel: "",
  timezone: "",
};

/**
 * Pulls form-defaults out of an existing workspace for the edit dialog.
 * `image` icons aren't editable here (no uploader yet) — they collapse
 * to "none" so the user can replace via emoji/lucide or keep "none" to
 * clear on save.
 */
export const workspaceToFormValues = (
  workspace: Workspace,
): WorkspaceFormValues => ({
  name: workspace.name,
  description: workspace.description ?? "",
  iconType:
    workspace.iconType === "emoji" || workspace.iconType === "lucide"
      ? workspace.iconType
      : "none",
  iconValue:
    workspace.iconType === "emoji" || workspace.iconType === "lucide"
      ? (workspace.iconValue ?? "")
      : "",
  themeId: workspace.themeId ?? "",
  embeddingProvider: workspace.embeddingProvider,
  embeddingModel: workspace.embeddingModel ?? "",
  // UTC is the default rather than a choice, so it shows as the empty state.
  timezone:
    workspace.timezone === DEFAULT_WORKSPACE_TIMEZONE ? "" : workspace.timezone,
});

const trimmedOrUndefined = (value: string): string | undefined => {
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
};

const buildIcon = (
  values: WorkspaceFormValues,
): WorkspaceCreateInput["icon"] => {
  if (values.iconType === "none") return undefined;
  const trimmed = values.iconValue.trim();
  return trimmed.length === 0
    ? undefined
    : { type: values.iconType, value: trimmed };
};

export const formValuesToCreateInput = (
  values: WorkspaceFormValues,
): WorkspaceCreateInput => ({
  name: values.name.trim(),
  description: trimmedOrUndefined(values.description),
  icon: buildIcon(values),
  themeId: trimmedOrUndefined(values.themeId),
  embeddingProvider: values.embeddingProvider,
  embeddingModel: trimmedOrUndefined(values.embeddingModel),
  timezone: trimmedOrUndefined(values.timezone),
});

/**
 * Builds the update payload directly from current form values. The repo
 * accepts `null` for any nullable field to mean "clear", and the schema
 * allows it — so we emit explicit `null`s for empties rather than the
 * legacy `clear*` flags. Passing the same value the workspace already
 * has is a harmless no-op rewrite.
 */
export const formValuesToUpdateInput = (
  workspaceId: string,
  values: WorkspaceFormValues,
): WorkspaceUpdateInput => {
  const next = formValuesToCreateInput(values);
  return {
    workspaceId,
    name: next.name,
    description: next.description ?? null,
    icon: next.icon ?? null,
    themeId: next.themeId ?? null,
    embeddingProvider: next.embeddingProvider ?? null,
    embeddingModel: next.embeddingModel ?? null,
    timezone: next.timezone ?? null,
  };
};
