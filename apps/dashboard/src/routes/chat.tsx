import { createFileRoute, redirect } from "@tanstack/react-router";
import { parseChatSearchParams } from "~/features/chat/types";
import { resolveLegacyWorkspaceId } from "~/lib/resolve-active-workspace";

export const Route = createFileRoute("/chat")({
  validateSearch: parseChatSearchParams,
  beforeLoad: async ({ search }) => {
    const workspaceId = await resolveLegacyWorkspaceId();
    throw redirect({
      to: "/w/$workspaceId/chat",
      params: { workspaceId },
      search,
    });
  },
});
