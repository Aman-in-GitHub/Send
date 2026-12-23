import { chooseSaver } from "../files/savers/index.ts";
import { prepareStreamDownload } from "../files/savers/stream-download.ts";
import { formatBytes, formatDuration, SpeedMeter } from "../lib/format.ts";
import { type ReceiveError, ReceiveSession, type ReceiveState } from "../transfer/receive.ts";
import {
  $,
  DEFAULT_TITLE,
  onAction,
  setProgress,
  setSlot,
  showView,
  throttle,
  toast,
} from "./dom.ts";
import { describeFiles, renderFiles, titleFor } from "./files.ts";
import { keepAwake } from "./wake-lock.ts";

const ERRORS: Record<ReceiveError, [title: string, detail: string]> = {
  "invalid-link": ["This link isn't right.", "Check you copied all of it."],
  "not-found": ["This link isn't active.", "Ask the sender to open Send, or share again."],
  "room-full": ["Too many people at once.", "Try again in a minute."],
  unreachable: ["Couldn't reach Send.", "Check your connection."],
  "sender-left": ["The sender stopped sharing.", "Ask them to share again."],
  "connection-failed": ["Couldn't connect.", "Try another network, like mobile data."],
  "verification-failed": ["Connection not secure.", "Nothing was sent. Ask for a new link."],
  cancelled: ["Download cancelled.", "Links work once. Ask for a new one."],
  "save-failed": ["Couldn't save the files.", "Links work once. Ask for a new one."],
};

export function startReceiveFlow(secret: string): void {
  const session = new ReceiveSession();
  const meter = new SpeedMeter();

  session.on(
    "change",
    throttle((state: ReceiveState) => render(state, meter), 100),
  );
  onAction("download", () => void download(session));
  onAction("cancel-download", () => session.cancel());
  window.addEventListener("beforeunload", (event) => {
    if (session.state.status === "receiving") event.preventDefault();
  });

  void prepareStreamDownload();

  showView("connecting");
  void session.connect(secret);
}

let starting = false;

async function download(session: ReceiveSession): Promise<void> {
  if (starting) return;
  starting = true;
  try {
    await session.download(await chooseSaver(session.state.files));
  } catch (error) {
    if (!(error instanceof DOMException && error.name === "AbortError")) {
      toast("Couldn't open a place to save the files.");
    }
  } finally {
    starting = false;
  }
}

function render(state: ReceiveState, meter: SpeedMeter): void {
  switch (state.status) {
    case "connecting":
      showView("connecting");
      break;

    case "ready":
      setSlot("ready-title", titleFor(state.files));
      setSlot("ready-size", formatBytes(state.totalBytes));
      setSlot("ready-summary", describeFiles(state.files));
      renderFiles($("#ready-files"), state.files);
      showView("ready");
      break;

    case "receiving": {
      const fraction = state.bytes / (state.totalBytes || 1);
      const rate = meter.update(state.bytes);
      setProgress(fraction);
      setSlot("percent", String(Math.floor(fraction * 100)));
      setSlot("received", `${formatBytes(state.bytes)} of ${formatBytes(state.totalBytes)}`);
      setSlot("rate", rate ? `${formatBytes(rate)}/s` : "…");
      setSlot("eta", rate ? formatDuration((state.totalBytes - state.bytes) / rate) : "…");
      document.title = `${Math.floor(fraction * 100)}% - Send`;
      keepAwake(true);
      showView("receiving");
      break;
    }

    case "done":
      setProgress(1);
      setSlot("done-summary", describeFiles(state.files));
      document.title = DEFAULT_TITLE;
      keepAwake(false);
      showView("done");
      break;

    case "failed": {
      const error = state.error ?? "connection-failed";
      const [title, detail] = ERRORS[error];
      const icon = $<HTMLTemplateElement>("#error-icons").content.querySelector(
        `[data-error="${error}"]`,
      );
      $("#error-icon").replaceChildren(icon?.cloneNode(true) ?? "");
      setSlot("error-title", title);
      setSlot("error-detail", detail);
      document.title = DEFAULT_TITLE;
      keepAwake(false);
      showView("failed");
      break;
    }
  }
}
