import type { ServerMessage } from "../../shared/signaling.ts";
import type { PickedFile } from "../files/collect.ts";
import { Signal } from "../lib/async.ts";
import { Emitter } from "../lib/emitter.ts";
import type { SecureChannel } from "./channel.ts";
import { LinkSecret } from "./crypto.ts";
import { PeerConnection, type PeerOptions, type SignalData } from "./peer.ts";
import { type ControlMessage, type FileEntry, FLOW_WINDOW_BYTES, totalSize } from "./protocol.ts";
import { Signaling } from "./signaling.ts";

type ReceiverStatus = "connecting" | "waiting" | "receiving" | "done" | "failed";

export interface Receiver {
  id: string;
  status: ReceiverStatus;
  bytes: number;
}

export interface ShareState {
  link: string;
  files: FileEntry[];
  totalBytes: number;
  receivers: Receiver[];
  online: boolean;
}

export class ShareSession extends Emitter<{ change: ShareState }> {
  readonly link: string;
  readonly files: FileEntry[];
  readonly #picked: PickedFile[];
  readonly #secret: LinkSecret;
  readonly #signaling: Signaling;
  readonly #uploads = new Map<string, Upload>();

  static async start(picked: PickedFile[]): Promise<ShareSession> {
    const secret = await LinkSecret.generate();
    const signaling = await Signaling.connect(secret.roomId, "host");
    return new ShareSession(picked, secret, signaling);
  }

  private constructor(picked: PickedFile[], secret: LinkSecret, signaling: Signaling) {
    super();
    this.#picked = picked;
    this.#secret = secret;
    this.#signaling = signaling;
    this.link = `${location.origin}/#${secret.value}`;
    this.files = picked.map(({ file, path }) => ({
      path,
      size: file.size,
      type: file.type,
      lastModified: file.lastModified,
    }));

    signaling.on("message", (message) => this.#onSignaling(message));
    signaling.on("close", () => this.#changed());
  }

  get state(): ShareState {
    return {
      link: this.link,
      files: this.files,
      totalBytes: totalSize(this.files),
      receivers: [...this.#uploads.values()].map(({ id, status, bytes }) => ({
        id,
        status,
        bytes,
      })),
      online: this.#signaling.open,
    };
  }

  get busy(): boolean {
    return [...this.#uploads.values()].some((upload) => upload.status === "receiving");
  }

  stop(): void {
    this.#signaling.close();
    for (const upload of this.#uploads.values()) upload.close();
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
        const upload = new Upload(message.peerId, options, this.#picked, this.files, () =>
          this.#changed(),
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
  readonly #acked = new Signal();
  #channel: SecureChannel | undefined;
  #started = false;

  constructor(
    readonly id: string,
    options: PeerOptions,
    picked: PickedFile[],
    manifest: FileEntry[],
    onChange: () => void,
  ) {
    this.#picked = picked;
    this.#onChange = onChange;
    this.#peer = PeerConnection.host(options);
    this.#peer.on("fail", () => this.#finish("failed"));
    this.#peer.on("open", (channel) => {
      this.#channel = channel;
      channel.on("message", (message) => this.#onMessage(message));
      channel.on("close", () => this.#finish("failed"));
      this.#setStatus("waiting");
      void channel.send({ type: "manifest", files: manifest });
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
        if (this.#started) return;
        this.#started = true;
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
      if (!channel.closed) void channel.send({ type: "cancel" });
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
