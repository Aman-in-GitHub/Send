import { filesFromDrop, filesFromInput, type PickedFile } from "../files/collect.ts";
import { formatBytes, pluralize, SpeedMeter } from "../lib/format.ts";
import { type Receiver, ShareSession, type ShareState } from "../transfer/share.ts";
import {
  $,
  currentView,
  DEFAULT_TITLE,
  fromTemplate,
  onAction,
  setDragging,
  setProgress,
  setSlot,
  showView,
  throttle,
  toast,
  type View,
} from "./dom.ts";
import { describeFiles, renderFiles } from "./files.ts";
import { renderQr } from "./qr.ts";
import { keepAwake } from "./wake-lock.ts";

let session: ShareSession | undefined;
let unsubscribe: (() => void) | undefined;
const meters = new Map<string, SpeedMeter>();

export function startSendFlow(): void {
  const fileInput = $<HTMLInputElement>("#file-input");
  const folderInput = $<HTMLInputElement>("#folder-input");

  onAction("pick-files", () => openPicker(fileInput));
  onAction("pick-folder", () => openPicker(folderInput));
  for (const input of [fileInput, folderInput]) {
    input.addEventListener("change", () => {
      const picked = filesFromInput(input);
      input.value = "";
      void share(picked);
    });
    input.addEventListener("cancel", () => showView("pick"));
  }

  onAction("copy-link", () => void copyLink());
  onAction("share-link", () => {
    if (session) navigator.share({ title: "Files for you", url: session.link }).catch(() => {});
  });
  onAction("stop-sharing", () => end("pick"));
  onAction("send-more", () => showView("pick"));

  listenForDrops();
  window.addEventListener("beforeunload", (event) => {
    if (session?.busy) event.preventDefault();
  });
}

function openPicker(input: HTMLInputElement): void {
  showOpening("Waiting for your files");
  input.click();
}

function showOpening(status: string): void {
  setSlot("opening-status", status);
  $("#app").removeAttribute("data-progress");
  showView("opening");
}

async function share(picked: PickedFile[]): Promise<void> {
  if (picked.length === 0) {
    showView("pick");
    return toast("There's nothing in there to send.");
  }

  showOpening("Creating your link");
  try {
    session = await ShareSession.start(picked, (read) => {
      setSlot("opening-status", `Reading ${read} of ${pluralize(picked.length, "file")}`);
      setProgress(read / picked.length);
      $("#app").setAttribute("data-progress", "");
    });
  } catch {
    showView("pick");
    return toast("Couldn't create a link. Check your connection and try again.");
  }

  const { link, files } = session;
  $<HTMLInputElement>("#share-link").value = link;
  $("#qr").innerHTML = renderQr(link);
  $("#native-share").hidden = typeof navigator.share !== "function";
  $("#receivers").replaceChildren();
  setSlot("share-summary", describeFiles(files));
  setSlot("sent-summary", describeFiles(files));
  renderFiles($("#share-files"), files);
  meters.clear();

  unsubscribe = session.on("change", throttle(render, 150));
  render(session.state);
  showView("share");
  keepAwake(true);
}

function end(view: View): void {
  unsubscribe?.();
  session?.stop();
  session = undefined;
  document.title = DEFAULT_TITLE;
  keepAwake(false);
  showView(view);
}

async function copyLink(): Promise<void> {
  if (!session) return;
  try {
    await navigator.clipboard.writeText(session.link);
    setSlot("copy-label", "Copied");
    setTimeout(() => setSlot("copy-label", "Copy"), 1800);
  } catch {
    $<HTMLInputElement>("#share-link").select();
    toast("Press Ctrl+C (⌘C on Mac) to copy the link.");
  }
}

function render(state: ShareState): void {
  if (!session) return;
  const finished = state.receivers.find(({ status }) => status === "done" || status === "failed");
  if (finished) return end(finished.status === "done" ? "sent" : "unsent");

  const list = $("#receivers");
  const seen = new Set<string>();

  for (const receiver of state.receivers) {
    seen.add(receiver.id);
    let row = list.querySelector<HTMLElement>(`[data-id="${receiver.id}"]`);
    if (!row) {
      row = fromTemplate("receiver-template");
      row.dataset.id = receiver.id;
      list.append(row);
    }
    const fraction = receiver.bytes / (state.totalBytes || 1);
    $(".meter > span", row).style.setProperty("--progress", String(fraction));
    $(".receiver-status", row).textContent = statusText(receiver, fraction);
  }
  for (const row of list.querySelectorAll<HTMLElement>("[data-id]")) {
    if (!seen.has(row.dataset.id ?? "")) row.remove();
  }

  $("#receivers-empty").hidden = state.receivers.length > 0;
  const count = $("#receivers-count");
  count.hidden = state.receivers.length === 0;
  count.textContent = pluralize(state.receivers.length, "receiver");
  $("#offline-alert").hidden = state.online;

  const active = state.receivers.find((receiver) => receiver.status === "receiving");
  document.title = active
    ? `${Math.floor((active.bytes / (state.totalBytes || 1)) * 100)}% sent - Send`
    : DEFAULT_TITLE;
}

function statusText(receiver: Receiver, fraction: number): string {
  switch (receiver.status) {
    case "connecting":
      return "Connecting…";
    case "waiting":
      return "Connected";
    case "receiving": {
      const meter = meters.get(receiver.id) ?? new SpeedMeter();
      meters.set(receiver.id, meter);
      const rate = meter.update(receiver.bytes);
      return `${Math.floor(fraction * 100)}%${rate ? ` · ${formatBytes(rate)}/s` : ""}`;
    }
    case "done":
      return "Done";
    case "failed":
      return "Disconnected";
  }
}

function hasFiles(event: DragEvent): boolean {
  return event.dataTransfer?.types.includes("Files") ?? false;
}

function listenForDrops(): void {
  let depth = 0;

  window.addEventListener("dragenter", (event) => {
    if (!hasFiles(event)) return;
    depth++;
    setDragging(currentView() === "pick");
  });
  window.addEventListener("dragleave", () => {
    depth = Math.max(0, depth - 1);
    if (depth === 0) setDragging(false);
  });
  window.addEventListener("dragover", (event) => {
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = currentView() === "pick" && hasFiles(event) ? "copy" : "none";
    }
  });
  window.addEventListener("drop", (event) => {
    event.preventDefault();
    depth = 0;
    setDragging(false);
    if (currentView() !== "pick" || !event.dataTransfer || !hasFiles(event)) return;
    filesFromDrop(event.dataTransfer).then(share, () => toast("Couldn't read those files."));
  });
}
