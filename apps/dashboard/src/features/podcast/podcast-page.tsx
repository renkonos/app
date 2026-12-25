import type { PodcastLengthPreset } from "@renkonos/core";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Input,
  Label,
  PodcastIcon,
  RenkonSpinner,
  Textarea,
} from "@renkonos/ui";
import { Link } from "@tanstack/react-router";
import { AlertCircle } from "lucide-react";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import { EnumToggleGroup } from "~/components/enum-toggle-group";
import { EpisodeCard } from "~/components/episode-card";
import {
  useStartPodcast,
  useWorkspaceEpisodes,
} from "~/hooks/use-podcast-episodes";
import { PageHeader } from "~/layout/page-header";
import { LENGTH_OPTIONS } from "~/lib/podcast-length-options";
import type { PodcastCapability } from "~/server/services";

type PodcastPageProps = {
  workspaceId: string;
  capability: PodcastCapability;
};

type ChatLinkProps = { workspaceId: string; children: ReactNode };

const ChatLink = ({ workspaceId, children }: ChatLinkProps) => (
  <Button
    variant="link"
    size="sm"
    className="h-auto p-0 align-baseline"
    render={
      <Link to="/w/$workspaceId/chat" params={{ workspaceId }}>
        {children}
      </Link>
    }
  />
);

type PageDescriptionProps = { workspaceId: string };

const PageDescription = ({ workspaceId }: PageDescriptionProps) => (
  <>
    Two-host episodes generated from this workspace. Generate from a{" "}
    <ChatLink workspaceId={workspaceId}>chat</ChatLink> for an episode grounded
    in that conversation.
  </>
);

type UnavailableNoticeProps = { workspaceId: string };

const UnavailableNotice = ({ workspaceId }: UnavailableNoticeProps) => (
  <Alert>
    <AlertCircle className="size-4" />
    <AlertTitle>Audio generation unavailable</AlertTitle>
    <AlertDescription className="flex flex-col items-start gap-2">
      <span>The voice service isn't configured for this workspace.</span>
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

type TopicGeneratorSubmit = {
  topic: string;
  focus: string | undefined;
  lengthPreset: PodcastLengthPreset;
};

type TopicGeneratorCardProps = {
  disabled: boolean;
  pending: boolean;
  onSubmit: (values: TopicGeneratorSubmit) => void;
};

/**
 * The topic-driven path, for an episode that isn't an artifact of any
 * conversation. Generating from a chat (Studio) gives the hosts real context;
 * this one re-runs retrieval from the string you type.
 */
function TopicGeneratorCard({
  disabled,
  pending,
  onSubmit,
}: TopicGeneratorCardProps) {
  const topicId = useId();
  const focusId = useId();
  const lengthId = useId();
  const [topic, setTopic] = useState("");
  const [focus, setFocus] = useState("");
  const [lengthPreset, setLengthPreset] =
    useState<PodcastLengthPreset>("default");

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!topic.trim() || disabled) return;
    onSubmit({
      topic: topic.trim(),
      focus: focus.trim() || undefined,
      lengthPreset,
    });
  };

  return (
    <Card className="surface-panel overflow-hidden border-border/50">
      <form onSubmit={handleSubmit}>
        <CardHeader className="border-border/60 border-b bg-secondary/70 pt-6">
          <CardTitle className="flex items-center gap-2 text-lg">
            <PodcastIcon className="size-4 text-primary" aria-hidden />
            Generate from a topic
          </CardTitle>
          <CardDescription>
            Searches the workspace, drafts a host/guest script, then renders the
            audio.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4 p-6">
          <div className="flex flex-col gap-2">
            <Label htmlFor={topicId}>Topic</Label>
            <Input
              id={topicId}
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="What should the episode cover?"
              disabled={disabled}
              required
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor={focusId}>Focus (optional)</Label>
            <Textarea
              id={focusId}
              value={focus}
              onChange={(e) => setFocus(e.target.value)}
              placeholder="What should the hosts dig into?"
              rows={2}
              maxLength={1000}
              disabled={disabled}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label id={lengthId}>Length</Label>
            <EnumToggleGroup
              aria-labelledby={lengthId}
              value={lengthPreset}
              options={LENGTH_OPTIONS}
              onChange={setLengthPreset}
            />
          </div>
        </CardContent>
        <CardFooter className="flex flex-wrap items-center justify-between gap-3 border-border/60 border-t bg-secondary/40 py-4">
          <Button
            type="submit"
            size="sm"
            disabled={disabled || pending || !topic.trim()}
          >
            {pending || disabled ? (
              <RenkonSpinner data-icon="inline-start" />
            ) : (
              <PodcastIcon data-icon="inline-start" aria-hidden />
            )}
            {disabled ? (
              <span className="shimmer">Generating…</span>
            ) : (
              "Generate"
            )}
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}

export function PodcastPage({ workspaceId, capability }: PodcastPageProps) {
  const episodes = useWorkspaceEpisodes(workspaceId, capability.enabled);
  const start = useStartPodcast();
  const isRunning = episodes.data?.some((e) => e.status === "running") ?? false;

  if (!capability.enabled) {
    return (
      <div className="flex flex-col gap-8">
        <PageHeader
          title="Podcast"
          description={<PageDescription workspaceId={workspaceId} />}
        />
        <UnavailableNotice workspaceId={workspaceId} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Podcast"
        description={<PageDescription workspaceId={workspaceId} />}
      />

      <TopicGeneratorCard
        disabled={isRunning}
        pending={start.isPending}
        onSubmit={(values) =>
          start.mutate({
            workspaceId,
            topic: values.topic,
            ...(values.focus ? { focus: values.focus } : {}),
            lengthPreset: values.lengthPreset,
          })
        }
      />

      {episodes.data?.length === 0 ? (
        <div className="rounded-lg border border-border/60 border-dashed p-8 text-center text-muted-foreground text-sm">
          No episodes yet. Generate one above, or open a{" "}
          <ChatLink workspaceId={workspaceId}>chat</ChatLink> and use Studio to
          turn that conversation into an audio overview.
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {episodes.data?.map((episode) => (
            <EpisodeCard
              key={episode.id}
              episode={episode}
              workspaceId={workspaceId}
              context="workspace"
            />
          ))}
        </div>
      )}
    </div>
  );
}
