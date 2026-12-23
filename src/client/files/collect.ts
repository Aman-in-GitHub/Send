import type { FileEntry } from "../transfer/protocol.ts";

const MAX_BLOCK_MS = 50;

export interface PickedFile {
  file: File;
  path: string;
}

export async function readEntries(
  picked: readonly PickedFile[],
  onProgress: (read: number) => void,
): Promise<FileEntry[]> {
  const entries: FileEntry[] = [];
  let lastPause = performance.now();
  for (const { file, path } of picked) {
    entries.push({ path, size: file.size, type: file.type, lastModified: file.lastModified });
    if (performance.now() - lastPause > MAX_BLOCK_MS) {
      onProgress(entries.length);
      await new Promise((resolve) => setTimeout(resolve));
      lastPause = performance.now();
    }
  }
  return entries;
}

export async function filesFromDrop(dataTransfer: DataTransfer): Promise<PickedFile[]> {
  const entries = [...dataTransfer.items]
    .filter((item) => item.kind === "file")
    .map((item) => item.webkitGetAsEntry())
    .filter((entry) => entry !== null);

  if (entries.length === 0) {
    return [...dataTransfer.files].map((file) => ({ file, path: file.name }));
  }
  return (await Promise.all(entries.map((entry) => walk(entry, "")))).flat();
}

export function filesFromInput(input: HTMLInputElement): PickedFile[] {
  return [...(input.files ?? [])].map((file) => ({
    file,
    path: file.webkitRelativePath || file.name,
  }));
}

async function walk(entry: FileSystemEntry, prefix: string): Promise<PickedFile[]> {
  const path = prefix + entry.name;
  if (isFile(entry)) {
    const file = await new Promise<File>((resolve, reject) => entry.file(resolve, reject));
    return [{ file, path }];
  }
  if (isDirectory(entry)) {
    const children = await readAll(entry.createReader());
    return (await Promise.all(children.map((child) => walk(child, `${path}/`)))).flat();
  }
  return [];
}

async function readAll(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  const all: FileSystemEntry[] = [];
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
      reader.readEntries(resolve, reject),
    );
    if (batch.length === 0) return all;
    all.push(...batch);
  }
}

function isFile(entry: FileSystemEntry): entry is FileSystemFileEntry {
  return entry.isFile;
}

function isDirectory(entry: FileSystemEntry): entry is FileSystemDirectoryEntry {
  return entry.isDirectory;
}
