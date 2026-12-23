import type { ServerMessage } from "../../shared/signaling.ts";
import { type PickedFile, readEntries } from "../files/collect.ts";
import { delay, Signal } from "../lib/async.ts";
import { Emitter } from "../lib/emitter.ts";
import type { SecureChannel } from "./channel.ts";
import { LinkSecret, randomBytes, toBase64Url } from "./crypto.ts";
import { PeerConnection, type PeerOptions, type SignalData } from "./peer.ts";
import {
  type ControlMessage,
  type FileEntry,
  FLOW_WINDOW_BYTES,
  MANIFEST_BATCH_FILES,
  totalSize,
} from "./protocol.ts";
import { Signaling } from "./signaling.ts";

const RECONNECT_DELAY_MS = 2_000;

type ReceiverStatus = "connecting" | "waiting" | "receiving" | "done" | "failed";

export interface Receiver {
  id: string;
  status: ReceiverStatus;
  bytes: number;
}

export interface ShareState {
  totalBytes: number;
  receivers: Receiver[];
  online: boolean;
}

export class ShareSession extends Emitter<{ change: ShareState }> {
  readonly link: string;
  readonly files: FileEntry[];
  readonly #picked: PickedFile[];
  readonly #secret: LinkSecret;
  readonly #hostKey: string;
  #signaling: Signaling;
  readonly #uploads = new Map<string, Upload>();
  readonly #ended = new AbortController();
  #claimed = false;

  static async start(
    picked: PickedFile[],
    onProgress: (read: number) => void,
  ): Promise<ShareSession> {
    const secret = await LinkSecret.generate();
    const hostKey = toBase64Url(randomBytes(16));
    const files = await readEntries(picked, onProgress);
    const signaling = await Signaling.connect(secret.roomId, "host", hostKey);
    return new ShareSession(picked, files, secret, hostKey, signaling);
  }

  private constructor(
    picked: PickedFile[],
    files: FileEntry[],
    secret: LinkSecret,
    hostKey: string,
    signaling: Signaling,
  ) {
    super();
    this.#picked = picked;
    this.#secret = secret;
    this.#hostKey = hostKey;
    this.#signaling = signaling;
    this.link = `${location.origin}/#${secret.value}`;
    this.files = files;

    this.#listen(signaling);

    const { signal } = this.#ended;
    const check = () => this.#signaling.check();
    document.addEventListener("visibilitychange", check, { signal });
    window.addEventListener("online", check, { signal });
  }

  get state(): ShareState {
    return {
      totalBytes: totalSize(this.files),
      receivers: [...this.#uploads.values()].map(({ id, status, bytes }) => ({
        id,
        status,
        bytes,
      })),
      online: this.#claimed || this.#signaling.open,
    };
  }

  get busy(): boolean {
    return [...this.#uploads.values()].some((upload) => upload.status === "receiving");
  }

  stop(): void {
    this.#ended.abort();
    this.#signaling.close();
    for (const upload of this.#uploads.values()) upload.close();
  }

  #listen(signaling: Signaling): void {
    signaling.on("message", (message) => this.#onSignaling(message));
    signaling.on("close", () => void this.#reconnect());
  }

  async #reconnect(): Promise<void> {
    const { signal } = this.#ended;
    this.#changed();
    while (!signal.aborted) {
      try {
        const signaling = await Signaling.connect(this.#secret.roomId, "host", this.#hostKey);
        if (signal.aborted) return signaling.close();
        this.#signaling = signaling;
        this.#listen(signaling);
        return this.#changed();
      } catch {
        await delay(RECONNECT_DELAY_MS);
      }
    }
  }

  #onSignaling(message: ServerMessage): void {
    switch (message.type) {
      case "peer-joined": {
        const options: PeerOptions = {
          secret: this.#secret,
          guestId: message.peerId,
          iceServers: this.#signaling.iceServers,
          signal: (data) => this.#signaling.send(data, message.peerId),
        };
        const upload = new Upload(
          message.peerId,
          options,
          this.#picked,
          this.files,
          () => this.#uploadChanged(message.peerId),
          () => this.#claim(message.peerId),
        );
        this.#uploads.set(message.peerId, upload);
        this.#changed();
        break;
      }
      case "peer-left": {
        const upload = this.#uploads.get(message.peerId);
        if (upload?.status === "connecting") {
          upload.close();
          this.#uploads.delete(message.peerId);
          this.#changed();
        }
        break;
      }
      case "signal":
        this.#uploads.get(message.from)?.handle(message.data as SignalData);
        break;
    }
  }

  #claim(id: string): boolean {
    if (this.#claimed) return false;
    this.#claimed = true;
    this.#ended.abort();
    this.#signaling.close();
    for (const [other, upload] of this.#uploads) {
      if (other === id) continue;
      upload.close();
      this.#uploads.delete(other);
    }
    return true;
  }

  #uploadChanged(id: string): void {
    if (!this.#claimed && this.#uploads.get(id)?.status === "failed") this.#uploads.delete(id);
    this.#changed();
  }

  #changed(): void {
    this.emit("change", this.state);
  }
}

class Upload {
  status: ReceiverStatus = "connecting";
  bytes = 0;
  readonly #peer: PeerConnection;
  readonly #picked: PickedFile[];
  readonly #onChange: () => void;
  readonly #claim: () => boolean;
  readonly #acked = new Signal();
  #channel: SecureChannel | undefined;

  constructor(
    readonly id: string,
    options: PeerOptions,
    picked: PickedFile[],
    manifest: FileEntry[],
    onChange: () => void,
    claim: () => boolean,
  ) {
    this.#picked = picked;
    this.#onChange = onChange;
    this.#claim = claim;
    this.#peer = PeerConnection.host(options);
    this.#peer.on("fail", () => this.#finish("failed"));
    this.#peer.on("open", (channel) => {
      this.#channel = channel;
      channel.on("message", (message) => this.#onMessage(message));
      channel.on("close", () => this.#finish("failed"));
      this.#setStatus("waiting");
      for (let start = 0; start < manifest.length; start += MANIFEST_BATCH_FILES) {
        const end = start + MANIFEST_BATCH_FILES;
        const files = manifest.slice(start, end);
        channel.send({ type: "manifest", files, more: end < manifest.length });
      }
    });
  }

  handle(data: SignalData): void {
    void this.#peer.handle(data);
  }

  close(): void {
    this.#channel?.close();
    this.#peer.close();
    this.#acked.notify();
  }

  #onMessage(message: ControlMessage): void {
    switch (message.type) {
      case "request":
        if (!this.#claim()) return;
        this.#setStatus("receiving");
        void this.#send();
        break;
      case "ack":
        this.bytes = message.bytes;
        this.#acked.notify();
        this.#onChange();
        break;
      case "received":
        this.#finish("done");
        break;
      case "cancel":
        this.#finish("failed");
        break;
    }
  }

  async #send(): Promise<void> {
    const channel = this.#channel;
    if (!channel) return;
    let sent = 0;
    try {
      for await (const chunk of readChunks(this.#picked, this.#peer.chunkSize)) {
        while (sent - this.bytes > FLOW_WINDOW_BYTES) {
          if (channel.closed) throw new Error("Channel closed");
          await this.#acked.wait();
        }
        await channel.sendChunk(chunk);
        sent += chunk.byteLength;
      }
    } catch {
      channel.send({ type: "cancel" });
      this.#finish("failed");
    }
  }

  #finish(status: "done" | "failed"): void {
    if (this.status === "done" || this.status === "failed") return;
    this.#setStatus(status);
    this.close();
  }

  #setStatus(status: ReceiverStatus): void {
    this.status = status;
    this.#onChange();
  }
}

async function* readChunks(
  picked: readonly PickedFile[],
  size: number,
): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  const read = async (file: File, offset: number) =>
    new Uint8Array(await file.slice(offset, offset + size).arrayBuffer());

  for (const { file } of picked) {
    let next = file.size > 0 ? read(file, 0) : undefined;
    for (let offset = 0; next; offset += size) {
      const chunk = await next;
      next = offset + size < file.size ? read(file, offset + size) : undefined;
      yield chunk;
    }
  }
}
