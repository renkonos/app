import { zipSync } from "fflate";

export type FolderEntry = { path: string; file: File };

/**
 * Reads a `<input webkitdirectory>` FileList into {path, file} pairs using
 * each file's browser-populated `webkitRelativePath`.
 */
export const entriesFromFileList = (fileList: FileList): FolderEntry[] =>
  Array.from(fileList).map((file) => ({
    path:
      (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
      file.name,
    file,
  }));

function readAllEntries(
  dirEntry: FileSystemDirectoryEntry,
): Promise<FileSystemEntry[]> {
  const reader = dirEntry.createReader();
  const readBatch = (): Promise<FileSystemEntry[]> =>
    new Promise((resolve, reject) => reader.readEntries(resolve, reject));
  return (async () => {
    const all: FileSystemEntry[] = [];
    let batch = await readBatch();
    while (batch.length > 0) {
      all.push(...batch);
      batch = await readBatch();
    }
    return all;
  })();
}

/** Recursively walks a dropped `FileSystemEntry` (file or folder) into {path, file} pairs. */
export async function walkEntry(
  entry: FileSystemEntry,
  base = "",
): Promise<FolderEntry[]> {
  const path = base ? `${base}/${entry.name}` : entry.name;
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) =>
      (entry as FileSystemFileEntry).file(resolve, reject),
    );
    return [{ path, file }];
  }
  const children = await readAllEntries(entry as FileSystemDirectoryEntry);
  const nested = await Promise.all(
    children.map((child) => walkEntry(child, path)),
  );
  return nested.flat();
}

/** Top-level folder name from an entry's relative path, e.g. "docs/readme.md" -> "docs". */
export const topLevelFolderName = (entries: FolderEntry[]): string =>
  entries[0]?.path.split("/")[0] || "folder";

/** Zips a set of {path, file} entries into a single `.zip` File, client-side. */
export async function zipEntriesToFile(
  entries: FolderEntry[],
  archiveName: string,
): Promise<File> {
  const zippable: Record<string, Uint8Array> = {};
  for (const entry of entries) {
    zippable[entry.path] = new Uint8Array(await entry.file.arrayBuffer());
  }
  const zipped = zipSync(zippable);
  return new File([zipped], `${archiveName}.zip`, {
    type: "application/zip",
  });
}
