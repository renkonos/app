import type { ArtifactReference } from "@renkonos/core";
import type { AgentModelInfoDto, LlmModelDto } from "~/server/services";
import { ChatStarters, ChatStartHeading } from "./chat-start";
import { Composer } from "./composer/composer-client";
import type { StarterContext } from "./load-chat-data";
import { ModelPicker } from "./model-picker";

type EmptyChatPaneProps = {
  workspaceId: string;
  modelInfo: AgentModelInfoDto;
  completionModels: LlmModelDto[];
  starterContext: StarterContext;
  initialReferences: ArtifactReference[];
  isCreating: boolean;
  /** Opens a new conversation, optionally with its first message. */
  onNewChat: (
    seedPrompt?: string,
    references?: readonly ArtifactReference[],
  ) => void;
};

/** A workspace with no conversations: the first message makes the first one. */
export const EmptyChatPane = ({
  workspaceId,
  modelInfo,
  completionModels,
  starterContext,
  initialReferences,
  isCreating,
  onNewChat,
}: EmptyChatPaneProps) => (
  <div className="flex flex-1 flex-col justify-center overflow-y-auto">
    <ChatStartHeading />
    <div className="px-4 pb-4">
      <div className="mx-auto w-full max-w-184">
        <Composer
          workspaceId={workspaceId}
          starterContext={starterContext}
          initialReferences={initialReferences}
          isBusy={false}
          disabled={isCreating}
          onStop={() => {}}
          onNewChat={() => onNewChat()}
          onSend={({ text, references }) => {
            if (isCreating) return false;
            onNewChat(text, references);
            return true;
          }}
          modelSlot={
            <ModelPicker
              modelInfo={modelInfo}
              completionModels={completionModels}
            />
          }
        />
      </div>
    </div>
    <ChatStarters
      starterContext={starterContext}
      onSelect={(prompt) => onNewChat(prompt)}
      disabled={isCreating}
    />
  </div>
);
