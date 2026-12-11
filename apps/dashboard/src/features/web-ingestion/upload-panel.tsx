import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Field,
  FieldGroup,
  FieldLabel,
  Input,
  RenkonSpinner,
  Textarea,
} from "@renkonos/ui";
import tw from "@styled-cva/react";
import { FileUp, FolderUp, Send, Upload, X } from "lucide-react";
import * as React from "react";
import { EnumToggleGroup } from "~/components/enum-toggle-group";
import { BatchResults } from "./batch-results";
import { ExtractGraphField, MONO_LABEL } from "./extract-graph-field";
import {
  entriesFromFileList,
  topLevelFolderName,
  walkEntry,
  zipEntriesToFile,
} from "./folder-zip";
import { ModelGuardAlert } from "./model-guard-alert";
import { type UploadSource, useUploadIngestion } from "./upload-use-ingestion";
import { guardMessageOf, isIngestionBlocked } from "./use-ingestion-readiness";

const SOURCE_OPTIONS: ReadonlyArray<{ value: UploadSource; label: string }> = [
  { value: "file", label: "Upload files" },
  { value: "paste", label: "Paste text" },
];

type UploadPanelProps = {
  workspaceId: string;
  onJobIdsChange?: (jobIds: string[]) => void;
};

const DropArea = tw.label(
  [
    "flex flex-col items-center justify-center gap-2 rounded-lg border-2",
    "border-dashed p-8 text-center transition-colors cursor-pointer",
  ],
  {
    variants: {
      $dragging: {
        true: "border-primary bg-primary/5",
        false: "border-border/60 bg-card/40 hover:border-border/80",
      },
    },
    defaultVariants: { $dragging: false },
  },
);

export function UploadPanel({ workspaceId, onJobIdsChange }: UploadPanelProps) {
  const [source, setSource] = React.useState<UploadSource>("file");
  const u = useUploadIngestion(workspaceId, source, onJobIdsChange);
  const blocked = isIngestionBlocked(u.readiness);
  const guard = guardMessageOf(u.readiness, u.error);

  return (
    <Card className="surface-panel overflow-hidden">
      <CardHeader className="border-b border-border/60 bg-secondary/70 pt-6">
        <CardTitle className="flex items-center gap-2 text-lg">
          <Upload className="size-4 text-primary" aria-hidden />
          Upload artifacts
        </CardTitle>
        <CardDescription>
          Add a file (PDF, Markdown, or plain text), a .zip archive, a folder,
          or paste a note. Content is chunked, embedded, and optionally mined
          for entities.
        </CardDescription>
      </CardHeader>
      <CardContent className="p-6">
        <FieldGroup>
          <Field>
            <FieldLabel className={MONO_LABEL}>Source</FieldLabel>
            <EnumToggleGroup
              value={source}
              options={SOURCE_OPTIONS}
              onChange={setSource}
              className="justify-start"
            />
          </Field>

          {source === "file" ? (
            <>
              <UploadFileField files={u.files} onFiles={u.setFiles} />
              <ExcludeGlobsField
                value={u.excludeGlobs}
                onChange={u.setExcludeGlobs}
              />
            </>
          ) : (
            <UploadPasteField
              title={u.title}
              onTitle={u.setTitle}
              pasted={u.pasted}
              onPasted={u.setPasted}
            />
          )}

          <ExtractGraphField
            id="upload-extract"
            checked={u.extractGraph}
            onChange={u.setExtractGraph}
          />

          {guard && <ModelGuardAlert message={guard} />}

          <Button
            type="button"
            disabled={!u.ready || blocked || u.submit.isPending}
            onClick={() => u.submit.mutate()}
            className="w-full sm:w-auto"
          >
            {u.submit.isPending ? (
              <RenkonSpinner data-icon="inline-start" />
            ) : (
              <Send data-icon="inline-start" />
            )}
            {u.submit.isPending ? "Ingesting…" : "Ingest"}
          </Button>

          <BatchResults
            rows={u.statuses.rows}
            aggregate={u.statuses.aggregate}
          />
        </FieldGroup>
      </CardContent>
    </Card>
  );
}

type UploadFileFieldProps = {
  files: File[];
  onFiles: (files: File[]) => void;
};

/** Directory-flavored attributes not in the standard DOM typings. */
type DirectoryInputProps = {
  webkitdirectory?: string;
  directory?: string;
};

/** Resolves a dropped `FileSystemEntry` (file or folder) into plain `File`s. */
async function filesFromDroppedEntry(entry: FileSystemEntry): Promise<File> {
  if (entry.isFile) {
    return new Promise<File>((resolve, reject) =>
      (entry as FileSystemFileEntry).file(resolve, reject),
    );
  }
  const walked = await walkEntry(entry);
  return zipEntriesToFile(walked, entry.name);
}

/** Drag/drop + folder-picker state for `UploadFileField`, zipping folders client-side. */
function useFileDropZone(files: File[], onFiles: (files: File[]) => void) {
  const [dragging, setDragging] = React.useState(false);
  const [zipping, setZipping] = React.useState(false);

  const onDrop = async (event: React.DragEvent) => {
    event.preventDefault();
    setDragging(false);
    const entries = Array.from(event.dataTransfer.items)
      .map((item) => item.webkitGetAsEntry())
      .filter((entry): entry is FileSystemEntry => entry !== null);

    if (entries.length === 0) {
      onFiles([...files, ...Array.from(event.dataTransfer.files)]);
      return;
    }
    setZipping(true);
    try {
      const resolved = await Promise.all(entries.map(filesFromDroppedEntry));
      onFiles([...files, ...resolved]);
    } finally {
      setZipping(false);
    }
  };

  const onFolderInputChange = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const entries = entriesFromFileList(fileList);
    setZipping(true);
    try {
      const zip = await zipEntriesToFile(entries, topLevelFolderName(entries));
      onFiles([...files, zip]);
    } finally {
      setZipping(false);
    }
  };

  return { dragging, setDragging, zipping, onDrop, onFolderInputChange };
}

function UploadFileField({ files, onFiles }: UploadFileFieldProps) {
  const folderInputRef = React.useRef<HTMLInputElement>(null);
  const { dragging, setDragging, zipping, onDrop, onFolderInputChange } =
    useFileDropZone(files, onFiles);

  return (
    <Field>
      <FieldLabel className={MONO_LABEL}>Files</FieldLabel>
      <DropArea
        $dragging={dragging}
        onDragOver={(e: React.DragEvent) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e: React.DragEvent) => void onDrop(e)}
      >
        <FileUp className="size-5 text-muted-foreground" aria-hidden />
        <span className="text-sm">
          {zipping ? (
            "Zipping folder…"
          ) : (
            <>
              Drop files or folders, or{" "}
              <span className="text-primary">browse</span>
            </>
          )}
        </span>
        <span className="font-mono text-[11px] text-muted-foreground">
          PDF · Office · Markdown · plain text · .zip archives · up to 25 MiB
          each
        </span>
        <input
          type="file"
          multiple
          accept=".pdf,.md,.markdown,.txt,.text,.zip,.doc,.docx,.docm,.ppt,.pps,.pot,.pptx,.pptm,.ppsx,.ppsm,.xls,.xlsx,.xlsm,.xlsb,.odt,.ods,.odp,.rtf,.epub"
          className="hidden"
          onChange={(e) =>
            onFiles([...files, ...Array.from(e.target.files ?? [])])
          }
        />
      </DropArea>
      <button
        type="button"
        className="self-start text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        onClick={() => folderInputRef.current?.click()}
      >
        <FolderUp className="mr-1 inline size-3" aria-hidden />
        or select a folder
      </button>
      <input
        ref={folderInputRef}
        type="file"
        multiple
        className="hidden"
        {...({
          webkitdirectory: "",
          directory: "",
        } satisfies DirectoryInputProps)}
        onChange={(e) => void onFolderInputChange(e.target.files)}
      />
      <SelectedFilesList files={files} onFiles={onFiles} />
    </Field>
  );
}

function SelectedFilesList({ files, onFiles }: UploadFileFieldProps) {
  return files.length === 0 ? null : (
    <ul className="flex flex-col gap-1">
      {files.map((file, index) => (
        <li
          key={`${file.name}-${file.size}-${file.lastModified}`}
          className="flex items-center justify-between gap-3 rounded-md border border-border/60 bg-secondary/70 px-3 py-1.5 text-sm"
        >
          <span className="min-w-0 truncate font-mono text-xs">
            {file.name}
          </span>
          <button
            type="button"
            aria-label={`Remove ${file.name}`}
            onClick={() => onFiles(files.filter((_, i) => i !== index))}
            className="text-muted-foreground hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        </li>
      ))}
    </ul>
  );
}

type ExcludeGlobsFieldProps = {
  value: string;
  onChange: (value: string) => void;
};

function ExcludeGlobsField({ value, onChange }: ExcludeGlobsFieldProps) {
  return (
    <Field>
      <FieldLabel htmlFor="exclude-globs" className={MONO_LABEL}>
        Exclude patterns (optional)
      </FieldLabel>
      <Textarea
        id="exclude-globs"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={"node_modules/**&#10;*.lock&#10;dist/**"}
        rows={3}
        className="border-border/70 bg-card/85 font-mono text-xs"
      />
      <span className="font-mono text-[11px] text-muted-foreground">
        One glob per line, matched against paths inside the archive/folder.
      </span>
    </Field>
  );
}

type UploadPasteFieldProps = {
  title: string;
  onTitle: (value: string) => void;
  pasted: string;
  onPasted: (value: string) => void;
};

function UploadPasteField({
  title,
  onTitle,
  pasted,
  onPasted,
}: UploadPasteFieldProps) {
  return (
    <>
      <Field>
        <FieldLabel htmlFor="paste-title" className={MONO_LABEL}>
          Title (optional)
        </FieldLabel>
        <Input
          id="paste-title"
          value={title}
          onChange={(e) => onTitle(e.target.value)}
          placeholder="Pasted note"
          className="border-border/70 bg-card/85"
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="paste-body" className={MONO_LABEL}>
          Content
        </FieldLabel>
        <Textarea
          id="paste-body"
          value={pasted}
          onChange={(e) => onPasted(e.target.value)}
          placeholder="# Notes&#10;&#10;Paste markdown or plain text…"
          rows={8}
          className="border-border/70 bg-card/85 font-mono text-xs"
        />
      </Field>
    </>
  );
}
