import { createFileRoute } from "@tanstack/react-router";
import { ChatPage } from "~/features/chat/chat-page";
import {
  loadChatData,
  redirectToMostRecentConversationIfNone,
} from "~/features/chat/load-chat-data";
import {
  loaderDepsFromSearch,
  parseChatSearchParams,
} from "~/features/chat/types";

export const Route = createFileRoute("/w/$workspaceId/chat")({
  validateSearch: parseChatSearchParams,
  loaderDeps: ({ search }) => loaderDepsFromSearch(search),
  loader: async ({ deps, context }) => {
    await redirectToMostRecentConversationIfNone(context.workspaceId, deps);
    return loadChatData({
      workspaceId: context.workspaceId,
      conversation: deps.conversation,
      ref: deps.ref,
    });
  },
  component: ChatRoute,
});

function ChatRoute() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  return <ChatPage loaderData={data} search={search} />;
}
