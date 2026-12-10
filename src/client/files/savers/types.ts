import type { FileEntry } from "../../transfer/protocol.ts";

export interface Saver {
  open(entry: FileEntry): Promise<WritableStream<Uint8Array<ArrayBuffer>>>;
  finish(): Promise<void>;
  abort(reason?: unknown): Promise<void>;
}
