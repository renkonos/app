import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  RenkonSpinner,
  Textarea,
} from "@renkonos/ui";
import { Layers, Send } from "lucide-react";
import { EnumToggleGroup } from "~/components/enum-toggle-group";
import type { ArtifactLink, RecentWebArtifact } from "~/server/services";
import { BatchLinkPicker } from "./batch-link-picker";
import { BatchResults } from "./batch-results";
import { type BatchFormState, useBatchIngestion } from "./batch-use-ingestion";
import { ExtractGraphField, MONO_LABEL } from "./extract-graph-field";
import { ModelGuardAlert } from "./model-guard-alert";
import type { BatchSource } from "./search-params";
import { guardMessageOf, isIngestionBlocked } from "./use-ingestion-readiness";

const SOURCE_OPTIONS: ReadonlyArray<{ value: BatchSource; label: string }> = [
  { value: "paste", label: "Paste URLs" },
  { value: "drilldown", label: "From article" },
  { value: "repo", label: "GitHub subpath" },
  { value: "gitrepo", label: "Git clone" },
];

type BatchIngestionPanelProps = {
  workspaceId: string;
  artifacts: RecentWebArtifact[];
  source: BatchSource;
  onSourceChange: (source: BatchSource) => void;
  /** Reports the batch's enqueued job ids so the rail can dedupe them. */
  onJobIdsChange?: (jobIds: string[]) => void;
};

export function BatchIngestionPanel(props: BatchIngestionPanelProps) {
  const {
    form,
    urls,
    linksQuery,
    submit,
    submitRepo,
    submitGitRepo,
    statuses,
    readiness,
  } = useBatchIngestion(props.workspaceId, props.source, props.onJobIdsChange);
  const blocked = isIngestionBlocked(readiness);
  const guardMessage = guardMessageOf(readiness, form.validationError);
  const isRepo = props.source === "repo";
  const isGitRepo = props.source === "gitrepo";
  const repoReady = form.repoUrl.trim().length > 0;

  return (
    <Card className="surface-panel overflow-hidden">
      <CardHeader className="border-b border-border/60 bg-secondary/70 pt-6">
        <CardTitle className="flex items-center gap-2 text-lg">
          <Layers className="size-4 text-primary" aria-hidden />
          Batch ingestion
        </CardTitle>
        <CardDescription>
          Queue many URLs at once — paste a list or drill into a previously
          ingested article's links.
        </CardDescription>
      </CardHeader>
      <CardContent className="p-6">
        <FieldGroup>
          <BatchSourceSection
            source={props.source}
            onSourceChange={props.onSourceChange}
            artifacts={props.artifacts}
            form={form}
            linksQuery={linksQuery}
          />
          <ExtractGraphField
            id="batch-extract"
            checked={form.extractGraph}
            onChange={form.setExtractGraph}
          />
          {guardMessage && <ModelGuardAlert message={guardMessage} />}
          {isGitRepo ? (
            <RepoSubmitButton
              label="Clone & queue repository"
              pendingLabel="Queueing clone…"
              pending={submitGitRepo.isPending}
              disabled={blocked || !repoReady || submitGitRepo.isPending}
              onSubmit={() => submitGitRepo.mutate()}
            />
          ) : isRepo ? (
            <RepoSubmitButton
              label="Queue subpath"
              pendingLabel="Enumerating…"
              pending={submitRepo.isPending}
              disabled={blocked || !repoReady || submitRepo.isPending}
              onSubmit={() => submitRepo.mutate()}
            />
          ) : (
            <BatchSubmitButton
              count={urls.length}
              pending={submit.isPending}
              disabled={blocked || urls.length === 0 || submit.isPending}
              onSubmit={() => submit.mutate()}
            />
          )}
          <BatchResults rows={statuses.rows} aggregate={statuses.aggregate} />
        </FieldGroup>
      </CardContent>
    </Card>
  );
}

type BatchSourceSectionProps = {
  source: BatchSource;
  onSourceChange: (source: BatchSource) => void;
  artifacts: RecentWebArtifact[];
  form: BatchFormState;
  linksQuery: { data?: { links: ArtifactLink[] }; isFetching: boolean };
};

function BatchSourceSection({
  source,
  onSourceChange,
  artifacts,
  form,
  linksQuery,
}: BatchSourceSectionProps) {
  return (
    <>
      <Field>
        <FieldLabel className={MONO_LABEL}>Source</FieldLabel>
        <EnumToggleGroup
          value={source}
          options={SOURCE_OPTIONS}
          onChange={onSourceChange}
          className="justify-start"
        />
      </Field>
      {source === "paste" ? (
        <Field>
          <FieldLabel htmlFor="batch-urls" className={MONO_LABEL}>
            URLs
          </FieldLabel>
          <Textarea
            id="batch-urls"
            value={form.pasted}
            onChange={(event) => form.setPasted(event.target.value)}
            placeholder={"https://example.com/a\nhttps://example.com/b"}
            rows={6}
            className="border-border/70 bg-card/85 font-mono text-xs"
          />
          <FieldDescription className="text-xs italic">
            One URL per line — also accepts comma/space separated.
          </FieldDescription>
        </Field>
      ) : source === "repo" ? (
        <Field>
          <FieldLabel htmlFor="batch-repo" className={MONO_LABEL}>
            Repository subpath
          </FieldLabel>
          <Textarea
            id="batch-repo"
            value={form.repoUrl}
            onChange={(event) => form.setRepoUrl(event.target.value)}
            placeholder="https://github.com/owner/repo/tree/main/docs"
            rows={1}
            className="border-border/70 bg-card/85 font-mono text-xs"
          />
          <FieldDescription className="text-xs italic">
            HTTP fetch of a repo subdirectory (rate-limited). For a whole repo,
            use Git clone. Vendored dirs, lockfiles, binaries are skipped.
          </FieldDescription>
        </Field>
      ) : source === "gitrepo" ? (
        <GitRepoSourceField form={form} />
      ) : (
        <BatchLinkPicker
          artifacts={artifacts}
          artifactId={form.artifactId}
          onArtifactChange={form.setArtifactId}
          links={linksQuery.data?.links ?? []}
          loading={linksQuery.isFetching}
          selected={form.selected}
          onToggle={form.toggleSelected}
          onSelectAll={(all) => form.setSelected(new Set(all))}
          onClear={() => form.setSelected(new Set())}
        />
      )}
    </>
  );
}

type GitRepoSourceFieldProps = { form: BatchFormState };

function GitRepoSourceField({ form }: GitRepoSourceFieldProps) {
  return (
    <Field>
      <FieldLabel htmlFor="batch-gitrepo" className={MONO_LABEL}>
        Repository
      </FieldLabel>
      <Textarea
        id="batch-gitrepo"
        value={form.repoUrl}
        onChange={(event) => form.setRepoUrl(event.target.value)}
        placeholder="https://github.com/owner/repo"
        rows={1}
        className="border-border/70 bg-card/85 font-mono text-xs"
      />
      <FieldDescription className="text-xs italic">
        Clones a public repo and ingests each text/source file. Queues one job
        now; files appear in recent jobs as they process.
      </FieldDescription>
      <FieldLabel htmlFor="batch-gitrepo-exclude" className={MONO_LABEL}>
        Exclude patterns (optional)
      </FieldLabel>
      <Textarea
        id="batch-gitrepo-exclude"
        value={form.excludeGlobs}
        onChange={(event) => form.setExcludeGlobs(event.target.value)}
        placeholder={"node_modules/**&#10;*.lock&#10;dist/**"}
        rows={3}
        className="border-border/70 bg-card/85 font-mono text-xs"
      />
      <FieldDescription className="text-xs italic">
        One glob per line, matched against repo-relative paths.
      </FieldDescription>
    </Field>
  );
}

type BatchSubmitButtonProps = {
  count: number;
  pending: boolean;
  disabled: boolean;
  onSubmit: () => void;
};

function BatchSubmitButton({
  count,
  pending,
  disabled,
  onSubmit,
}: BatchSubmitButtonProps) {
  return (
    <Button
      type="button"
      disabled={disabled}
      onClick={onSubmit}
      className="w-full sm:w-auto"
    >
      {pending ? (
        <RenkonSpinner data-icon="inline-start" />
      ) : (
        <Send data-icon="inline-start" />
      )}
      {pending ? "Queueing…" : `Queue ${count} ${count === 1 ? "URL" : "URLs"}`}
    </Button>
  );
}

type RepoSubmitButtonProps = {
  label: string;
  pendingLabel: string;
  pending: boolean;
  disabled: boolean;
  onSubmit: () => void;
};

function RepoSubmitButton({
  label,
  pendingLabel,
  pending,
  disabled,
  onSubmit,
}: RepoSubmitButtonProps) {
  return (
    <Button
      type="button"
      disabled={disabled}
      onClick={onSubmit}
      className="w-full sm:w-auto"
    >
      {pending ? (
        <RenkonSpinner data-icon="inline-start" />
      ) : (
        <Send data-icon="inline-start" />
      )}
      {pending ? pendingLabel : label}
    </Button>
  );
}
