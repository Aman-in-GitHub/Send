import type { FileEntry } from "../../transfer/protocol.ts";
import { memorySaver, streamFileSaver, streamZipSaver } from "./download.ts";
import { canPickDirectory, canPickFile, pickDirectorySaver, pickFileSaver } from "./file-system.ts";
import { prepareStreamDownload } from "./stream-download.ts";
import type { Saver } from "./types.ts";

export type { Saver } from "./types.ts";

type Strategy = "stream" | "picker" | "memory";

async function strategyFor(files: readonly FileEntry[]): Promise<Strategy> {
  const forced = new URLSearchParams(location.search).get("saver");
  if (forced === "stream" || forced === "picker" || forced === "memory") return forced;
  if (await prepareStreamDownload()) return "stream";
  if (files.length === 1 ? canPickFile : canPickDirectory) return "picker";
  return "memory";
}

export async function chooseSaver(files: readonly FileEntry[]): Promise<Saver> {
  const [first] = files;
  const single = files.length === 1 && first ? first : undefined;
  switch (await strategyFor(files)) {
    case "stream":
      return single ? streamFileSaver() : streamZipSaver(files);
    case "picker":
      return single ? pickFileSaver(single.path) : pickDirectorySaver();
    case "memory":
      return memorySaver(files);
  }
}
