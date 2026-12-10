import { commonFolder, fileName } from "../files/savers/paths.ts";
import { formatBytes, pluralize } from "../lib/format.ts";
import { type FileEntry, totalSize } from "../transfer/protocol.ts";
import { $, fromTemplate } from "./dom.ts";

const MAX_LISTED = 500;

export function describeFiles(files: readonly FileEntry[]): string {
  return `${pluralize(files.length, "file")} · ${formatBytes(totalSize(files))}`;
}

export function titleFor(files: readonly FileEntry[]): string {
  const [first] = files;
  if (!first) return "Nothing";
  if (files.length === 1) return fileName(first.path);
  return commonFolder(files) ?? pluralize(files.length, "file");
}

export function renderFiles(list: HTMLElement, files: readonly FileEntry[]): void {
  const rows = files.slice(0, MAX_LISTED).map((file) => {
    const row = fromTemplate("file-template");
    $(".file-path", row).textContent = file.path;
    $(".file-size", row).textContent = formatBytes(file.size);
    row.title = file.path;
    return row;
  });
  if (files.length > MAX_LISTED) {
    const more = fromTemplate("file-template");
    $(".file-path", more).textContent = `and ${files.length - MAX_LISTED} more…`;
    rows.push(more);
  }
  list.replaceChildren(...rows);
}
