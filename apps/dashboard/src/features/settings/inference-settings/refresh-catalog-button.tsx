import { Button } from "@renkonos/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { Loader2, RefreshCw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { LLM_PROVIDER_STATUS_QUERY_KEY } from "~/lib/llm-provider-status-query";
import { refreshLlmCatalog } from "~/server/services";
import { SETTINGS_LABEL_CLASS } from "../settings-styles";

export function RefreshCatalogButton() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [pending, setPending] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={pending}
      onClick={async () => {
        setPending(true);
        try {
          const result = await refreshLlmCatalog();
          toast.success(
            `Catalog refreshed (Ollama: ${result.ollama}, OpenRouter: ${result.openrouter}, OpenAI-compatible: ${result.openaiCompatible})`,
          );
          await Promise.all([
            router.invalidate(),
            queryClient.invalidateQueries({
              queryKey: LLM_PROVIDER_STATUS_QUERY_KEY,
            }),
          ]);
        } catch (e) {
          toast.error(
            e instanceof Error ? e.message : "Failed to refresh catalog",
          );
        } finally {
          setPending(false);
        }
      }}
      className={SETTINGS_LABEL_CLASS}
    >
      {pending ? (
        <Loader2 className="mr-2 size-3 animate-spin" aria-hidden />
      ) : (
        <RefreshCw className="mr-2 size-3" aria-hidden />
      )}
      Refresh Catalog
    </Button>
  );
}
