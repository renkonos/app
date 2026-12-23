import type { ApiKey } from "@renkonos/core";
import { Badge, Button } from "@renkonos/ui";
import tw from "@styled-cva/react";
import { useRouter } from "@tanstack/react-router";
import { KeyRound, Plus } from "lucide-react";
import * as React from "react";
import { toast } from "sonner";
import { CopyButton } from "~/components/copy-button";
import { InlineEmpty } from "~/components/inline-empty";
import { SettingsCard } from "~/components/settings-card";
import { useViewer } from "~/hooks/use-viewer";
import type { Viewer } from "~/lib/viewer";
import {
  createApiKey,
  revokeApiKey,
  updateApiKeyTools,
} from "~/server/services/api-keys";
import {
  ApiKeyScopeDialog,
  type ApiKeyScopeDraft,
} from "./api-key-scope-dialog";

const KeyName = tw.span("", {
  variants: { $revoked: "text-muted-foreground line-through" },
});

type ApiKeysCardProps = {
  apiKeys: ApiKey[];
};

const NEW_KEY_DRAFT: ApiKeyScopeDraft = { name: "", allowedTools: null };

type ApiKeysListProps = {
  apiKeys: ApiKey[];
  issuedSecret: string | null;
  onDismissSecret: () => void;
  onEdit: (key: ApiKey) => void;
  onRevoke: (key: ApiKey) => void;
};

const ApiKeysList = ({
  apiKeys,
  issuedSecret,
  onDismissSecret,
  onEdit,
  onRevoke,
}: ApiKeysListProps) => (
  <>
    {issuedSecret ? (
      <IssuedSecret secret={issuedSecret} onDismiss={onDismissSecret} />
    ) : null}
    {apiKeys.length === 0 ? (
      <InlineEmpty className="py-4">
        No keys issued. The shared MCP key above still grants full access.
      </InlineEmpty>
    ) : (
      apiKeys.map((key) => (
        <ApiKeyRow
          key={key.id}
          apiKey={key}
          onEdit={() => onEdit(key)}
          onRevoke={() => onRevoke(key)}
        />
      ))
    )}
  </>
);

type ApiKeyDialogsProps = {
  creating: boolean;
  editing: ApiKey | null;
  onCreatingChange: (open: boolean) => void;
  onEditingChange: (key: ApiKey | null) => void;
  onCreate: (draft: ApiKeyScopeDraft) => Promise<void>;
  onEdit: (draft: ApiKeyScopeDraft) => Promise<void>;
};

const ApiKeyDialogs = ({
  creating,
  editing,
  onCreatingChange,
  onEditingChange,
  onCreate,
  onEdit,
}: ApiKeyDialogsProps) => (
  <>
    <ApiKeyScopeDialog
      open={creating}
      onOpenChange={onCreatingChange}
      mode="create"
      initial={NEW_KEY_DRAFT}
      onSubmit={onCreate}
    />
    <ApiKeyScopeDialog
      open={editing !== null}
      onOpenChange={(open) => !open && onEditingChange(null)}
      mode="edit"
      initial={{
        name: editing?.name ?? "",
        allowedTools: editing?.allowedTools ?? null,
      }}
      onSubmit={onEdit}
    />
  </>
);

/**
 * Issued MCP keys, each scoped to the tools it may call.
 *
 * The shared key in "MCP Access" still works and is unrestricted; keys issued
 * here are how a client gets less than everything — a CI job that may search
 * but not forget, an integration that may read but not drive a browser.
 */
export function ApiKeysCard({ apiKeys }: ApiKeysCardProps) {
  const [creating, setCreating] = React.useState(false);
  const [editing, setEditing] = React.useState<ApiKey | null>(null);
  const [issuedSecret, setIssuedSecret] = React.useState<string | null>(null);
  const { onCreate, onEdit, onRevoke } = useApiKeyActions({
    editing,
    setCreating,
    setEditing,
    setIssuedSecret,
  });

  return (
    <>
      <SettingsCard
        icon={KeyRound}
        title="API Keys"
        description="Issue keys for MCP clients and restrict each one to the tools it needs. Secrets are shown once and stored only as a hash."
        action={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setCreating(true)}
          >
            <Plus className="size-3.5" aria-hidden />
            New key
          </Button>
        }
        contentClassName="divide-y divide-border/50"
      >
        <ApiKeysList
          apiKeys={apiKeys}
          issuedSecret={issuedSecret}
          onDismissSecret={() => setIssuedSecret(null)}
          onEdit={setEditing}
          onRevoke={onRevoke}
        />
      </SettingsCard>
      <ApiKeyDialogs
        creating={creating}
        editing={editing}
        onCreatingChange={setCreating}
        onEditingChange={setEditing}
        onCreate={onCreate}
        onEdit={onEdit}
      />
    </>
  );
}

type ApiKeyActionsArgs = {
  editing: ApiKey | null;
  setCreating: (open: boolean) => void;
  setEditing: (key: ApiKey | null) => void;
  setIssuedSecret: (secret: string | null) => void;
};

/**
 * The three mutations, each ending in a router invalidation so the loader
 * re-reads the list rather than this component keeping a second copy of it.
 */
function useApiKeyActions({
  editing,
  setCreating,
  setEditing,
  setIssuedSecret,
}: ApiKeyActionsArgs) {
  const router = useRouter();

  const onCreate = async (draft: ApiKeyScopeDraft) => {
    const issued = await createApiKey({ data: asToolNames(draft) });
    setCreating(false);
    setIssuedSecret(issued.secret);
    await router.invalidate();
  };

  const onEdit = async (draft: ApiKeyScopeDraft) => {
    if (!editing) return;
    await updateApiKeyTools({
      data: { id: editing.id, allowedTools: asToolNames(draft).allowedTools },
    });
    setEditing(null);
    toast.success("Tool access updated");
    await router.invalidate();
  };

  const onRevoke = async (key: ApiKey) => {
    await revokeApiKey({ data: { id: key.id } });
    toast.success(`Revoked ${key.name}`);
    await router.invalidate();
  };

  return { onCreate, onEdit, onRevoke };
}

/** The server validates against `TOOL_NAMES`; this only narrows the type. */
const asToolNames = (draft: ApiKeyScopeDraft) => ({
  name: draft.name,
  allowedTools: draft.allowedTools as never,
});

type ApiKeyRowProps = {
  apiKey: ApiKey;
  onEdit: () => void;
  onRevoke: () => void;
};

function ApiKeyRow({ apiKey, onEdit, onRevoke }: ApiKeyRowProps) {
  const viewer = useViewer();
  const revoked = apiKey.revokedAt !== null;
  const scopeLabel =
    apiKey.allowedTools === null
      ? "Full access"
      : `${apiKey.allowedTools.length} tool${apiKey.allowedTools.length === 1 ? "" : "s"}`;

  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <div className="min-w-0 space-y-0.5">
        <div className="flex items-center gap-2 text-sm">
          <KeyName $revoked={revoked}>{apiKey.name}</KeyName>
          <span className="font-mono text-[11px] text-muted-foreground">
            {apiKey.keyPrefix}…
          </span>
        </div>
        <p className="text-xs text-muted-foreground" suppressHydrationWarning>
          {revoked
            ? `Revoked ${formatDate(apiKey.revokedAt, viewer)}`
            : apiKey.lastUsedAt
              ? `Last used ${formatDate(apiKey.lastUsedAt, viewer)}`
              : "Never used"}
        </p>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <Badge variant={revoked ? "outline" : "secondary"}>{scopeLabel}</Badge>
        {revoked ? null : (
          <>
            <Button type="button" variant="ghost" size="sm" onClick={onEdit}>
              Tool access
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={onRevoke}>
              Revoke
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

type IssuedSecretProps = {
  secret: string;
  onDismiss: () => void;
};

/** Shown once: nothing stores the secret, so this is the only chance to copy it. */
function IssuedSecret({ secret, onDismiss }: IssuedSecretProps) {
  return (
    <div className="mb-1 space-y-2 rounded-md border border-primary/40 bg-primary/5 p-3">
      <div className="text-xs">
        Copy this key now — it is stored only as a hash and cannot be shown
        again.
      </div>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded bg-background px-2 py-1.5 font-mono text-xs">
          {secret}
        </code>
        <CopyButton
          value={secret}
          label="API key"
          showLabel
          onCopied={() => toast.success("Key copied — it won't be shown again")}
        />
        <Button type="button" variant="ghost" size="sm" onClick={onDismiss}>
          Done
        </Button>
      </div>
    </div>
  );
}

const formatDate = (
  value: Date | null,
  { locale, timeZone }: Viewer,
): string =>
  value ? new Date(value).toLocaleString(locale, { timeZone }) : "—";
