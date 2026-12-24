import type { ArtifactReference } from "@renkonos/core";
import { redirect } from "@tanstack/react-router";
import {
  fetchServerList,
  fetchServerPaginated,
  type PaginatedList,
} from "~/server/response";
import type {
  AgentModelInfoDto,
  ConversationSummaryDto,
  ConversationWithMessagesDto,
  LlmModelDto,
} from "~/server/services";
import {
  getAgentModelInfo,
  getArtifact,
  getConversation,
  getVoiceCapabilities,
  listArtifacts,
  listConversations,
  listEntities,
  listEntityTypes,
  listLlmModels,
} from "~/server/services";
import type { ChatLoaderDeps } from "./types";

type ChatLoaderFetchResult = {
  conversations: ConversationSummaryDto[];
  active: ConversationWithMessagesDto | null;
  modelInfo: AgentModelInfoDto;
  completionModels: LlmModelDto[];
  recentArtifacts: PaginatedList<{ id: string; title: string }>;
  recentEntities: PaginatedList<{ name: string; type: string }>;
  entityTypes: string[];
  voiceEnabled: boolean;
  dictationEnabled: boolean;
};

async function fetchChatLoaderPayload(
  workspaceId: string,
  conversationId: string | undefined,
): Promise<ChatLoaderFetchResult> {
  const [
    conversations,
    active,
    modelInfo,
    completionModels,
    recentArtifacts,
    recentEntities,
    entityTypes,
    voiceCapabilities,
  ] = await Promise.all([
    fetchServerList(() =>
      listConversations({ data: { workspaceId, limit: 100 } }),
    ),
    conversationId
      ? getConversation({
          data: { workspaceId, conversationId },
        })
      : Promise.resolve(null),
    getAgentModelInfo(),
    fetchServerList(() => listLlmModels({ data: { role: "completion" } })),
    fetchServerPaginated(() =>
      listArtifacts({ data: { workspaceId, limit: 1 } }),
    ),
    fetchServerPaginated(() =>
      listEntities({ data: { workspaceId, limit: 1 } }),
    ),
    fetchServerList(() => listEntityTypes({ data: { workspaceId } })),
    getVoiceCapabilities(),
  ]);

  return {
    conversations,
    active,
    modelInfo,
    completionModels,
    recentArtifacts,
    recentEntities,
    entityTypes,
    voiceEnabled: voiceCapabilities.tts,
    dictationEnabled: voiceCapabilities.stt,
  };
}

function buildStarterContext(
  recentArtifacts: ChatLoaderFetchResult["recentArtifacts"],
  recentEntities: ChatLoaderFetchResult["recentEntities"],
  entityTypes: string[],
): StarterContext {
  const recentArtifact = recentArtifacts.items[0]
    ? {
        id: recentArtifacts.items[0].id,
        title: recentArtifacts.items[0].title,
      }
    : null;
  const topEntity = recentEntities.items[0]
    ? {
        name: recentEntities.items[0].name,
        type: recentEntities.items[0].type,
      }
    : null;
  return {
    recentArtifact,
    entityTypes,
    topEntity,
    artifactCount: recentArtifacts.total,
  };
}

export type StarterContext = {
  /** Most recently created artifact, if any. Drives "summarize the most recent" prompt. */
  recentArtifact: { id: string; title: string } | null;
  /** Distinct entity types in this workspace. Drives "list/explore type" prompts. */
  entityTypes: string[];
  /** Most recent entity, if any. Drives "show entities related to X" prompt. */
  topEntity: { name: string; type: string } | null;
  /** Total artifact count — used by the callout to pick empty-profile vs populated copy. */
  artifactCount: number;
};

export type ChatLoaderData = {
  workspaceId: string;
  conversations: ConversationSummaryDto[];
  active: ConversationWithMessagesDto | null;
  modelInfo: AgentModelInfoDto;
  completionModels: LlmModelDto[];
  starterContext: StarterContext;
  /** Artifacts to pre-attach to the composer (from the `?ref=` deep-link). */
  initialReferences: ArtifactReference[];
  /** Whether the TTS sidecar is configured — gates the chat voice controls. */
  voiceEnabled: boolean;
  /** Whether the STT sidecar is configured — gates the composer mic button. */
  dictationEnabled: boolean;
};

export type ChatLoaderInput = {
  /** Resolved by the root route's `beforeLoad` and read from route context. */
  workspaceId: string;
  conversation: string | undefined;
  /** Artifact ids deep-linked via `?ref=` to attach as references. */
  ref?: string | undefined;
};

/** Resolve the `?ref=` artifact ids to references (titles for the chips). */
async function resolveInitialReferences(
  workspaceId: string,
  ref: string | undefined,
): Promise<ArtifactReference[]> {
  const artifacts = await Promise.all(
    (ref?.split(",") ?? []).map((artifactId) =>
      getArtifact({ data: { workspaceId, artifactId } }),
    ),
  );
  return artifacts
    .filter((artifact) => artifact !== null)
    .map(({ id, title }) => ({ artifactId: id, title }));
}

/**
 * When chat opens with no `?conversation=` and history exists, land on the
 * newest-updated conversation (`listConversations` is already desc by
 * `updatedAt`). No-op when the list is empty so EmptyChatPane stays.
 */
export async function redirectToMostRecentConversationIfNone(
  workspaceId: string,
  search: ChatLoaderDeps,
): Promise<void> {
  if (search.conversation) return;

  const conversations = await fetchServerList(() =>
    listConversations({ data: { workspaceId, limit: 1 } }),
  );
  const mostRecentId = conversations[0]?.id;
  if (!mostRecentId) return;

  throw redirect({
    to: "/w/$workspaceId/chat",
    params: { workspaceId },
    search: { ...search, conversation: mostRecentId },
    replace: true,
  });
}

/**
 * Loader for the chat route. Fetches the conversation list plus the
 * active conversation (with messages) when one is selected via the
 * `?conversation=` search param.
 *
 * The active conversation hydrates the chat client's messages so refresh and deep
 * links restore exactly what was on screen — including paused approval cards
 * sitting on `messages.status = 'awaiting_approval'`.
 */
export async function loadChatData(
  input: ChatLoaderInput,
): Promise<ChatLoaderData> {
  const { workspaceId } = input;
  const [fetched, initialReferences] = await Promise.all([
    fetchChatLoaderPayload(workspaceId, input.conversation),
    resolveInitialReferences(workspaceId, input.ref),
  ]);

  return {
    workspaceId,
    conversations: fetched.conversations,
    active: fetched.active,
    modelInfo: fetched.modelInfo,
    completionModels: fetched.completionModels,
    starterContext: buildStarterContext(
      fetched.recentArtifacts,
      fetched.recentEntities,
      fetched.entityTypes,
    ),
    initialReferences,
    voiceEnabled: fetched.voiceEnabled,
    dictationEnabled: fetched.dictationEnabled,
  };
}
