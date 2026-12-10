import { fileName, safeSegments } from "./paths.ts";
import type { Saver } from "./types.ts";

interface FilePickers {
  showSaveFilePicker?(options?: { suggestedName?: string }): Promise<FileSystemFileHandle>;
  showDirectoryPicker?(options?: {
    id?: string;
    mode?: "read" | "readwrite";
    startIn?: "downloads";
  }): Promise<FileSystemDirectoryHandle>;
}

const pickers = globalThis as FilePickers;

export const canPickFile = typeof pickers.showSaveFilePicker === "function";
export const canPickDirectory = typeof pickers.showDirectoryPicker === "function";

export async function pickFileSaver(path: string): Promise<Saver> {
  const handle = await pickers.showSaveFilePicker?.({ suggestedName: fileName(path) });
  if (!handle) throw new Error("File picker unavailable");
  return {
    open: () => handle.createWritable(),
    finish: async () => {},
    abort: async () => {},
  };
}

export async function pickDirectorySaver(): Promise<Saver> {
  const root = await pickers.showDirectoryPicker?.({
    id: "send",
    mode: "readwrite",
    startIn: "downloads",
  });
  if (!root) throw new Error("Folder picker unavailable");
  return {
    async open(entry) {
      const segments = safeSegments(entry.path);
      const name = segments.pop() ?? "file";
      let folder = root;
      for (const segment of segments) {
        folder = await folder.getDirectoryHandle(segment, { create: true });
      }
      const file = await folder.getFileHandle(await freeName(folder, name), { create: true });
      return file.createWritable();
    },
    finish: async () => {},
    abort: async () => {},
  };
}

async function freeName(folder: FileSystemDirectoryHandle, name: string): Promise<string> {
  const dot = name.lastIndexOf(".");
  const [base, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  for (let copy = 0; ; copy++) {
    const candidate = copy === 0 ? name : `${base} (${copy})${extension}`;
    try {
      await folder.getFileHandle(candidate);
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotFoundError") return candidate;
    }
  }
}
