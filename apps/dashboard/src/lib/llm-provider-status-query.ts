import { useQuery } from "@tanstack/react-query";
import { fetchServerList } from "~/server/response";
import {
  getLlmProviderStatus,
  type LlmProviderStatusDto,
} from "~/server/services/llm-provider-status";

export const LLM_PROVIDER_STATUS_QUERY_KEY = ["llm-provider-status"] as const;

type LlmProviderStatusQueryOptions = {
  initialData?: LlmProviderStatusDto[];
};

/**
 * The single browser-side snapshot for LLM provider health. Settings
 * consumes this so the "Providers" card shows live online/offline state
 * instead of only the last catalog refresh's model count.
 */
export const useLlmProviderStatusQuery = (
  options: LlmProviderStatusQueryOptions = {},
) =>
  useQuery<LlmProviderStatusDto[]>({
    queryKey: LLM_PROVIDER_STATUS_QUERY_KEY,
    queryFn: () => fetchServerList(() => getLlmProviderStatus()),
    initialData: options.initialData,
  });
