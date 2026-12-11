import {
  Button,
  Checkbox,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  FieldLegend,
  FieldSet,
  Label,
  ScrollArea,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
} from "@renkonos/ui";
import { LinkIcon } from "lucide-react";
import * as React from "react";
import { SearchField } from "~/components/search-field";
import type { ArtifactLink, RecentWebArtifact } from "~/server/services";

type BatchLinkPickerProps = {
  artifacts: RecentWebArtifact[];
  artifactId: string | null;
  onArtifactChange: (id: string | null) => void;
  links: ArtifactLink[];
  loading: boolean;
  selected: ReadonlySet<string>;
  onToggle: (url: string) => void;
  onSelectAll: (urls: string[]) => void;
  onClear: () => void;
};

export const BatchLinkPicker = (props: BatchLinkPickerProps) => (
  <div className="flex flex-col gap-3">
    <Select
      value={props.artifactId ?? undefined}
      onValueChange={props.onArtifactChange}
    >
      <SelectTrigger>
        <SelectValue placeholder="Pick an ingested article…" />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {props.artifacts.map((artifact) => (
            <SelectItem key={artifact.id} value={artifact.id}>
              {artifact.title}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
    {props.artifactId && <LinkChecklist {...props} />}
  </div>
);

function LinkChecklist(props: BatchLinkPickerProps) {
  const [query, setQuery] = React.useState("");
  const filtered = React.useMemo(
    () => filterLinks(props.links, query),
    [props.links, query],
  );
  const selectedHere = props.links.filter((l) => props.selected.has(l.url));

  if (props.loading) return <ChecklistSkeleton />;
  if (props.links.length === 0) return <NoLinksEmpty />;

  return (
    <FieldSet>
      <FieldLegend
        variant="label"
        className="mb-0 flex items-center justify-between font-mono text-[11px] uppercase tracking-widest text-muted-foreground"
      >
        <span>Links</span>
        <span>{selectedHere.length} selected</span>
      </FieldLegend>
      <SearchField
        size="sm"
        value={query}
        onValueChange={setQuery}
        placeholder="Filter links…"
        aria-label="Filter links"
      />
      <div className="flex gap-2">
        <Button
          type="button"
          size="xs"
          variant="ghost"
          onClick={() => props.onSelectAll(filtered.map((l) => l.url))}
        >
          Select {query ? "filtered" : "all"} ({filtered.length})
        </Button>
        <Button type="button" size="xs" variant="ghost" onClick={props.onClear}>
          Clear
        </Button>
      </div>
      <ScrollArea className="h-56 rounded-md border border-border/60 p-2">
        <ul className="flex flex-col gap-1">
          {filtered.map((link) => (
            <LinkRow
              key={link.url}
              link={link}
              checked={props.selected.has(link.url)}
              onToggle={props.onToggle}
            />
          ))}
        </ul>
      </ScrollArea>
    </FieldSet>
  );
}

type LinkRowProps = {
  link: ArtifactLink;
  checked: boolean;
  onToggle: (url: string) => void;
};

function LinkRow({ link, checked, onToggle }: LinkRowProps) {
  return (
    <li>
      <Label className="flex cursor-pointer items-start gap-2 rounded px-1 py-1 hover:bg-muted/50">
        <Checkbox
          checked={checked}
          onCheckedChange={() => onToggle(link.url)}
          className="mt-0.5"
        />
        <span className="min-w-0">
          <span className="block truncate text-sm">{link.text}</span>
          <span className="block truncate font-mono text-xs text-muted-foreground">
            {link.url}
          </span>
        </span>
      </Label>
    </li>
  );
}

function ChecklistSkeleton() {
  return (
    <div className="flex flex-col gap-2">
      <Skeleton className="h-8 w-full" />
      <Skeleton className="h-56 w-full" />
    </div>
  );
}

function NoLinksEmpty() {
  return (
    <Empty className="border border-border/60 py-8">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <LinkIcon />
        </EmptyMedia>
        <EmptyTitle>No outbound links</EmptyTitle>
        <EmptyDescription>
          This article has no followable links to ingest.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

function filterLinks(links: ArtifactLink[], query: string): ArtifactLink[] {
  const q = query.trim().toLowerCase();
  return !q
    ? links
    : links.filter(
        (link) =>
          link.url.toLowerCase().includes(q) ||
          link.text.toLowerCase().includes(q),
      );
}
