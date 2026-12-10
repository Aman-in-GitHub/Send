import type { FileEntry } from "../../transfer/protocol.ts";

const RESERVED = new Set('<>:"|?*');

const safeChar = (char: string) => (char.charCodeAt(0) < 32 || RESERVED.has(char) ? "_" : char);

export function safeSegments(path: string): string[] {
  const segments = path
    .split(/[\\/]+/)
    .map((segment) => Array.from(segment, safeChar).join("").trim())
    .filter((segment) => segment !== "" && segment !== "." && segment !== "..");
  return segments.length > 0 ? segments : ["file"];
}

export function safePath(path: string): string {
  return safeSegments(path).join("/");
}

export function fileName(path: string): string {
  return safeSegments(path).at(-1) ?? "file";
}

export function commonFolder(files: readonly FileEntry[]): string | undefined {
  const tops = new Set(files.map((file) => safeSegments(file.path)[0]));
  const [only] = tops;
  const nested = files.every((file) => safeSegments(file.path).length > 1);
  return tops.size === 1 && nested ? only : undefined;
}

export function archiveName(files: readonly FileEntry[]): string {
  return `${commonFolder(files) ?? `send-${new Date().toISOString().slice(0, 10)}`}.zip`;
}
