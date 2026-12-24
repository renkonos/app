import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@renkonos/ui";
import { Link } from "@tanstack/react-router";
import { AudioLines } from "lucide-react";
import { useState } from "react";
import { EpisodeCard } from "~/components/episode-card";
import {
  useConversationEpisodes,
  usePodcastCapability,
  useStartPodcast,
} from "~/hooks/use-podcast-episodes";
import { AudioOverviewForm } from "./audio-overview-form";

type StudioPopoverProps = {
  workspaceId: string;
  conversationId: string;
};

type UnavailableNoticeProps = { workspaceId: string };

const UnavailableNotice = ({ workspaceId }: UnavailableNoticeProps) => (
  <Alert>
    <AlertTitle>Audio generation unavailable</AlertTitle>
    <AlertDescription className="flex flex-col items-start gap-2">
      <span>The voice service isn't configured.</span>
      <Button
        variant="link"
        size="sm"
        className="h-auto p-0"
        render={
          <Link to="/w/$workspaceId/settings" params={{ workspaceId }}>
            Open settings
          </Link>
        }
      />
    </AlertDescription>
  </Alert>
);

type StudioPanelBodyProps = StudioPopoverProps & {
  /** Only poll while visible so background chats stay quiet. */
  enabled?: boolean;
};

export function StudioPanelBody({
  workspaceId,
  conversationId,
  enabled: active = true,
}: StudioPanelBodyProps) {
  const capability = usePodcastCapability(active);
  const episodes = useConversationEpisodes(workspaceId, conversationId, active);
  const enabled = capability.data?.enabled ?? true;
  const start = useStartPodcast();
  const isRunning = episodes.data?.some((e) => e.status === "running") ?? false;

  return (
    <div className="flex flex-col gap-4">
      {enabled ? (
        <AudioOverviewForm
          disabled={isRunning}
          pending={start.isPending}
          onSubmit={(values) =>
            start.mutate({
              workspaceId,
              conversationId,
              ...(values.focus ? { focus: values.focus } : {}),
              lengthPreset: values.lengthPreset,
            })
          }
        />
      ) : (
        <UnavailableNotice workspaceId={workspaceId} />
      )}

      {episodes.data?.map((episode) => (
        <EpisodeCard
          key={episode.id}
          episode={episode}
          workspaceId={workspaceId}
          context="conversation"
        />
      ))}
    </div>
  );
}

/**
 * Studio entry point: turns the current conversation into an audio overview.
 * Context comes from the conversation itself — the sources it surfaced and
 * the answers it produced — so the only inputs here are an optional steer
 * and a length.
 */
export function StudioPopover({
  workspaceId,
  conversationId,
}: StudioPopoverProps) {
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Generate an audio overview of this conversation"
            title="Audio overview"
            className="size-8 shrink-0 text-muted-foreground"
          >
            <AudioLines className="size-4" aria-hidden />
          </Button>
        }
      />
      <PopoverContent
        side="top"
        align="start"
        sideOffset={8}
        className="flex max-h-[70vh] w-[26rem] max-w-[calc(100vw-2rem)] flex-col gap-4 overflow-y-auto"
      >
        <PopoverHeader>
          <PopoverTitle>Audio Overview</PopoverTitle>
          <PopoverDescription>
            Two hosts discuss this conversation and the sources it drew on.
          </PopoverDescription>
        </PopoverHeader>

        <StudioPanelBody
          workspaceId={workspaceId}
          conversationId={conversationId}
          enabled={open}
        />
      </PopoverContent>
    </Popover>
  );
}
