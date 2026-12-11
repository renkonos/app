import {
  BrandWordmark,
  Button,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@renkonos/ui";
import { MessageSquarePlus } from "lucide-react";
import type { AgentModelInfoDto, LlmModelDto } from "~/server/services";
import { ActiveModelBadge } from "./active-model-badge";
import type { StarterContext } from "./load-chat-data";
import { buildSuggestions } from "./starter-suggestions";
import { SuggestionGrid } from "./suggestion-grid";

type EmptyChatPaneProps = {
  modelInfo: AgentModelInfoDto;
  completionModels: LlmModelDto[];
  starterContext: StarterContext;
  isCreating: boolean;
  /** Opens a new conversation, optionally seeded with a first message. */
  onNewChat: (seedPrompt?: string) => void;
};

export const EmptyChatPane = ({
  modelInfo,
  completionModels,
  starterContext,
  isCreating,
  onNewChat,
}: EmptyChatPaneProps) => (
  <div className="flex flex-1 flex-col">
    <div className="flex flex-1 items-center justify-center p-8">
      <Empty className="max-w-3xl">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <MessageSquarePlus />
          </EmptyMedia>
          <EmptyTitle>
            Chat with <BrandWordmark />
          </EmptyTitle>
          <EmptyDescription>
            Ask about anything in this workspace. The agent searches your
            sources, reads the graph, and cites what it used.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent className="max-w-xl">
          <Button
            className="mt-2"
            onClick={() => onNewChat()}
            disabled={isCreating}
          >
            {isCreating ? "Opening…" : "New conversation"}
          </Button>
          <SuggestionGrid
            suggestions={buildSuggestions(starterContext)}
            onSelect={(prompt) => onNewChat(prompt)}
          />
        </EmptyContent>
      </Empty>
    </div>
    <div className="border-t border-border/60 bg-background/80 px-4 py-3 backdrop-blur">
      <div className="mx-auto flex w-full max-w-4xl justify-end">
        <ActiveModelBadge
          modelInfo={modelInfo}
          completionModels={completionModels}
        />
      </div>
    </div>
  </div>
);
