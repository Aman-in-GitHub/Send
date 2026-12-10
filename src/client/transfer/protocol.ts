export interface FileEntry {
  path: string;
  size: number;
  type: string;
  lastModified: number;
}

export type ControlMessage =
  | { type: "manifest"; files: FileEntry[] }
  | { type: "request" }
  | { type: "ack"; bytes: number }
  | { type: "received" }
  | { type: "cancel" };

export const MAX_CHUNK_BYTES = 256 * 1024;
export const SAFE_CHUNK_BYTES = 64 * 1024;
export const MESSAGE_OVERHEAD_BYTES = 1024;
export const ACK_INTERVAL_BYTES = 1024 * 1024;
export const FLOW_WINDOW_BYTES = 16 * 1024 * 1024;

export function totalSize(files: readonly FileEntry[]): number {
  return files.reduce((sum, file) => sum + file.size, 0);
}
