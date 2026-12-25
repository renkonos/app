import { match } from "@onrails/pattern";
import type {
  PodcastEpisode,
  PodcastEpisodeStage,
  PodcastEpisodeStatus,
  PodcastEpisodeTurn,
} from "@renkonos/core";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  cn,
  DocumentIcon,
  Progress,
} from "@renkonos/ui";
import { Link } from "@tanstack/react-router";
import { formatDistanceToNow } from "date-fns";
import { AlertCircle, Download } from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  type EpisodeCardContext,
  type EpisodeOrigin,
  episodeOrigin,
} from "~/lib/episode-origin";

type EpisodeCardProps = {
  episode: PodcastEpisode;
  workspaceId: string;
  context: EpisodeCardContext;
};

const STAGE_LABELS: Record<PodcastEpisodeStage, string> = {
  searching: "Gathering sources…",
  scripting: "Writing the script…",
  rendering: "Rendering audio…",
};

type TerminalStatus = Exclude<PodcastEpisodeStatus, "running">;

const TERMINAL_STATUS_LABELS: Record<TerminalStatus, string> = {
  succeeded: "Ready",
  failed: "Generation failed",
};

/** A running episode says which stage it's in; a finished one, how it ended. */
const statusLabel = (episode: PodcastEpisode): string =>
  episode.status === "running"
    ? STAGE_LABELS[episode.stage]
    : TERMINAL_STATUS_LABELS[episode.status];

/** Tokens only (DESIGN.md §6A): the guest sits indented under the host so the
 * two voices read as an exchange rather than one column of text. */
const SPEAKER_STYLE: Record<PodcastEpisodeTurn["speaker"], string> = {
  host: "border-primary/60",
  guest: "ml-6 border-border",
};

/** Bytes are workspace-scoped; the id alone is not a key to the audio. */
const audioHref = (episodeId: string, workspaceId: string): string =>
  `/api/podcast/${episodeId}?workspace=${encodeURIComponent(workspaceId)}`;

const formatDuration = (ms: number): string => {
  const totalSeconds = Math.round(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
};

type SourceChipsProps = {
  episode: PodcastEpisode;
  workspaceId: string;
};

const SourceChips = ({ episode, workspaceId }: SourceChipsProps) =>
  !episode.sources?.length ? null : (
    <ul className="flex flex-wrap gap-2">
      {episode.sources.map((source) => (
        <li key={source.artifactId}>
          <Button
            variant="outline"
            size="sm"
            className="h-7 max-w-[18rem] justify-start text-xs"
            title={source.title}
            render={
              <Link
                to="/w/$workspaceId/artifacts/$artifactId"
                params={{ workspaceId, artifactId: source.artifactId }}
              >
                <span className="truncate">{source.title}</span>
              </Link>
            }
          />
        </li>
      ))}
    </ul>
  );

type TranscriptProps = { episode: PodcastEpisode };

/** Static, speaker-labelled transcript. Follow-along highlighting needs
 * per-turn offsets out of `stitchWav`, which is a later pass. */
const Transcript = ({ episode }: TranscriptProps) => {
  const [open, setOpen] = useState(false);
  if (!episode.script?.length) return null;

  return (
    <div className="flex flex-col gap-3">
      <Button
        variant="ghost"
        size="sm"
        className="w-fit"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <DocumentIcon data-icon="inline-start" aria-hidden />
        {open ? "Hide transcript" : "Show transcript"}
      </Button>
      {open && (
        <ol className="flex max-w-prose flex-col gap-3">
          {episode.script.map((turn, index) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: turns have no id, the list never reorders, and identical lines are legitimate dialogue
              key={`${index}-${turn.speaker}`}
              className={cn(
                "flex flex-col gap-1 border-l-2 pl-3",
                SPEAKER_STYLE[turn.speaker],
              )}
            >
              <span className="font-medium font-mono text-[11px] text-muted-foreground uppercase tracking-wide">
                {turn.speaker}
              </span>
              <p className="text-sm leading-relaxed">{turn.text}</p>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
};

type OriginLabelProps = { origin: EpisodeOrigin; workspaceId: string };

const OriginLabel = ({ origin, workspaceId }: OriginLabelProps) =>
  match(origin)
    .returnType<ReactNode>()
    .with({ kind: "this-conversation" }, () => (
      <span>From this conversation</span>
    ))
    .with({ kind: "chat" }, ({ conversationId }) => (
      <Button
        variant="link"
        size="sm"
        className="h-auto p-0 text-xs"
        render={
          <Link
            to="/w/$workspaceId/chat"
            params={{ workspaceId }}
            search={{ conversation: conversationId }}
          >
            From a chat
          </Link>
        }
      />
    ))
    .with({ kind: "deleted-chat" }, () => <span>From a deleted chat</span>)
    .with({ kind: "topic" }, () => <span>From a topic</span>)
    .exhaustive();

type RunningBodyProps = { episode: PodcastEpisode };

const RunningBody = ({ episode }: RunningBodyProps) => {
  const pct =
    episode.turnsTotal > 0
      ? Math.min(
          100,
          Math.round((episode.turnsDone / episode.turnsTotal) * 100),
        )
      : 0;
  return (
    <Progress value={episode.stage === "rendering" ? pct : null}>
      <span className="text-muted-foreground text-xs">
        {episode.stage === "rendering"
          ? `${episode.turnsDone}/${episode.turnsTotal} turns`
          : STAGE_LABELS[episode.stage]}
      </span>
    </Progress>
  );
};

export function EpisodeCard({
  episode,
  workspaceId,
  context,
}: EpisodeCardProps) {
  const href = audioHref(episode.id, workspaceId);

  return (
    <Card className="surface-panel overflow-hidden border-border/50">
      <CardHeader className="border-border/60 border-b bg-secondary/70 pt-6">
        <CardTitle className="text-base">{episode.title}</CardTitle>
        {episode.focus && (
          <p className="line-clamp-2 text-muted-foreground text-sm">
            {episode.focus}
          </p>
        )}
        <CardDescription className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <span>{statusLabel(episode)}</span>
          <span aria-hidden>·</span>
          <time dateTime={episode.createdAt.toISOString()}>
            {formatDistanceToNow(episode.createdAt, { addSuffix: true })}
          </time>
          {episode.status === "succeeded" && episode.durationMs !== null && (
            <Badge variant="outline" className="font-mono text-[11px]">
              {formatDuration(episode.durationMs)}
            </Badge>
          )}
          <span aria-hidden>·</span>
          <OriginLabel
            origin={episodeOrigin(episode, context)}
            workspaceId={workspaceId}
          />
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 p-6">
        {episode.status === "running" && <RunningBody episode={episode} />}

        {episode.status === "failed" && (
          <Alert variant="destructive">
            <AlertCircle className="size-4" />
            <AlertTitle>Generation failed</AlertTitle>
            <AlertDescription>
              {episode.error ?? "Podcast generation failed."}
            </AlertDescription>
          </Alert>
        )}

        {episode.status === "succeeded" && (
          <div className="flex flex-col gap-3">
            {/* biome-ignore lint/a11y/useMediaCaption: generated speech has no captions source */}
            <audio controls src={href} className="w-full" />
            <a
              href={href}
              download={`${episode.title}.mp3`}
              className="inline-flex w-fit items-center gap-2 text-primary text-sm hover:underline"
            >
              <Download className="size-4" aria-hidden />
              Download MP3
            </a>
          </div>
        )}

        <SourceChips episode={episode} workspaceId={workspaceId} />
        <Transcript episode={episode} />
      </CardContent>
    </Card>
  );
}
