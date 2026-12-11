import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@renkonos/ui";
import { MessageSquarePlus } from "lucide-react";
import type { StarterContext } from "./load-chat-data";
import { buildSuggestions } from "./starter-suggestions";
import { SuggestionGrid } from "./suggestion-grid";

type NewConversationCalloutProps = {
  onSuggestionSelect: (text: string) => void;
  starterContext: StarterContext;
};

export function NewConversationCallout({
  onSuggestionSelect,
  starterContext,
}: NewConversationCalloutProps) {
  const suggestions = buildSuggestions(starterContext);
  const isEmpty = starterContext.artifactCount === 0;

  return (
    <div className="flex flex-1 items-center justify-center p-8">
      <Empty className="max-w-3xl">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <MessageSquarePlus />
          </EmptyMedia>
          <EmptyTitle>New conversation</EmptyTitle>
          <EmptyDescription>
            {isEmpty
              ? "This workspace is empty. Start by ingesting a webpage — the agent will browse, extract entities, and (with your approval) build the knowledge graph as you go."
              : "Pick a starter or type your own. The agent will search, browse, and (with your approval) ingest new sources on demand."}
          </EmptyDescription>
        </EmptyHeader>
        <SuggestionGrid
          suggestions={suggestions}
          onSelect={onSuggestionSelect}
        />
      </Empty>
    </div>
  );
}
