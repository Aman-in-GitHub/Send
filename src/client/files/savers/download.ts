import { makeZip, predictLength } from "client-zip";
import { AsyncQueue } from "../../lib/async.ts";
import type { FileEntry } from "../../transfer/protocol.ts";
import { archiveName, fileName, safePath } from "./paths.ts";
import { streamDownload } from "./stream-download.ts";
import type { Saver } from "./types.ts";

type Bytes = Uint8Array<ArrayBuffer>;

interface ZipEntry {
  name: string;
  lastModified: Date;
  size?: number;
  input: ReadableStream<Bytes> | Blob;
}

export function streamFileSaver(): Saver {
  return {
    open: (entry) => streamDownload(fileName(entry.path), entry.size),
    finish: async () => {},
    abort: async () => {},
  };
}

export async function streamZipSaver(files: readonly FileEntry[]): Promise<Saver> {
  const entries = new AsyncQueue<ZipEntry>();
  const length = predictLength(
    files.map((file) => ({ name: safePath(file.path), size: file.size })),
  );
  const output = await streamDownload(archiveName(files), Number(length));

  let current: TransformStreamDefaultController<Bytes> | undefined;
  const piping = makeZip(entries).pipeTo(output);
  piping.catch((error) => current?.error(error));

  return {
    async open(entry) {
      const { readable, writable } = new TransformStream<Bytes, Bytes>({
        start: (controller) => {
          current = controller;
        },
      });
      entries.push({
        name: safePath(entry.path),
        lastModified: new Date(entry.lastModified),
        size: entry.size,
        input: readable,
      });
      return writable;
    },
    async finish() {
      entries.end();
      await piping;
    },
    async abort(reason) {
      entries.fail(reason);
      await piping.catch(() => {});
    },
  };
}

export function memorySaver(files: readonly FileEntry[]): Saver {
  const saved: ZipEntry[] = [];
  return {
    async open(entry) {
      const parts: Bytes[] = [];
      return new WritableStream<Bytes>({
        write: (chunk) => {
          parts.push(chunk);
        },
        close: () => {
          saved.push({
            name: safePath(entry.path),
            lastModified: new Date(entry.lastModified),
            input: new Blob(parts, { type: entry.type }),
          });
        },
      });
    },
    async finish() {
      const [only] = saved;
      if (files.length === 1 && only)
        return triggerDownload(only.input as Blob, fileName(only.name));
      triggerDownload(await new Response(makeZip(saved)).blob(), archiveName(files));
    },
    async abort() {
      saved.length = 0;
    },
  };
}

function triggerDownload(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
