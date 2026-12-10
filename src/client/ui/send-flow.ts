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
  setSlot,
  showView,
  throttle,
  toast,
} from "./dom.ts";
import { describeFiles, renderFiles } from "./files.ts";
import { renderQr } from "./qr.ts";
import { keepAwake } from "./wake-lock.ts";

let session: ShareSession | undefined;
let unsubscribe: (() => void) | undefined;
let joined = 0;
const meters = new Map<string, SpeedMeter>();

export function startSendFlow(): void {
  const fileInput = $<HTMLInputElement>("#file-input");
  const folderInput = $<HTMLInputElement>("#folder-input");

  onAction("pick-files", () => fileInput.click());
  onAction("pick-folder", () => folderInput.click());
  for (const input of [fileInput, folderInput]) {
    input.addEventListener("change", () => {
      const picked = filesFromInput(input);
      input.value = "";
      void share(picked);
    });
  }

  onAction("copy-link", () => void copyLink());
  onAction("share-link", () => {
    if (session) navigator.share({ title: "Files for you", url: session.link }).catch(() => {});
  });
  onAction("stop-sharing", stop);

  listenForDrops();
  window.addEventListener("beforeunload", (event) => {
    if (session?.busy) event.preventDefault();
  });
}

async function share(picked: PickedFile[]): Promise<void> {
  if (picked.length === 0) return toast("There's nothing in there to send.");

  showView("opening");
  try {
    session = await ShareSession.start(picked);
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
  renderFiles($("#share-files"), files);
  meters.clear();
  joined = 0;

  unsubscribe = session.on("change", throttle(render, 150));
  render(session.state);
  showView("share");
  keepAwake(true);
}

function stop(): void {
  unsubscribe?.();
  session?.stop();
  session = undefined;
  document.title = DEFAULT_TITLE;
  keepAwake(false);
  showView("pick");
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
  const list = $("#receivers");
  const seen = new Set<string>();

  for (const receiver of state.receivers) {
    seen.add(receiver.id);
    let row = list.querySelector<HTMLElement>(`[data-id="${receiver.id}"]`);
    if (!row) {
      row = fromTemplate("receiver-template");
      row.dataset.id = receiver.id;
      $(".receiver-name", row).textContent = `Receiver ${++joined}`;
      list.append(row);
    }
    const fraction = receiver.status === "done" ? 1 : receiver.bytes / (state.totalBytes || 1);
    row.dataset.status = receiver.status;
    $(".meter > span", row).style.setProperty("--progress", String(fraction));
    $(".receiver-status", row).textContent = statusText(receiver, fraction);
  }
  for (const row of list.querySelectorAll<HTMLElement>("[data-id]")) {
    if (!seen.has(row.dataset.id ?? "")) row.remove();
  }

  const done = state.receivers.filter((receiver) => receiver.status === "done").length;
  $("#receivers-empty").hidden = state.receivers.length > 0;
  const count = $("#receivers-count");
  count.hidden = state.receivers.length === 0;
  count.textContent = `${pluralize(state.receivers.length, "receiver")}${done ? ` · ${done} done` : ""}`;
  $("#offline-alert").hidden = state.online;

  const active = state.receivers.filter((receiver) => receiver.status === "receiving");
  const sent = active.reduce((sum, receiver) => sum + receiver.bytes, 0);
  const total = active.length * state.totalBytes;
  document.title = active.length
    ? `${Math.floor((sent / (total || 1)) * 100)}% sent - Send`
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
