import type { Saver } from "../files/savers/types.ts";
import { AsyncQueue } from "../lib/async.ts";
import { Emitter } from "../lib/emitter.ts";
import type { SecureChannel } from "./channel.ts";
import { LinkSecret } from "./crypto.ts";
import { PeerConnection, type PeerFailure, type SignalData } from "./peer.ts";
import { ACK_INTERVAL_BYTES, type ControlMessage, type FileEntry, totalSize } from "./protocol.ts";
import { Signaling, SignalingError } from "./signaling.ts";

type ReceiveStatus = "connecting" | "ready" | "receiving" | "done" | "failed";

export type ReceiveError =
  | "invalid-link"
  | "not-found"
  | "room-full"
  | "unreachable"
  | "sender-left"
  | "cancelled"
  | "save-failed"
  | PeerFailure;

export interface ReceiveState {
  status: ReceiveStatus;
  files: FileEntry[];
  totalBytes: number;
  bytes: number;
  error?: ReceiveError;
}

export class ReceiveSession extends Emitter<{ change: ReceiveState }> {
  #state: ReceiveState = { status: "connecting", files: [], totalBytes: 0, bytes: 0 };
  #signaling: Signaling | undefined;
  #peer: PeerConnection | undefined;
  #channel: SecureChannel | undefined;
  readonly #chunks = new AsyncQueue<Uint8Array<ArrayBuffer>>();

  get state(): ReceiveState {
    return this.#state;
  }

  async connect(secretValue: string): Promise<void> {
    const secret = await LinkSecret.parse(secretValue);
    if (!secret) return this.#fail("invalid-link");

    let signaling: Signaling;
    try {
      signaling = await Signaling.connect(secret.roomId, "guest");
    } catch (error) {
      const code = error instanceof SignalingError ? error.code : "unreachable";
      return this.#fail(code === "room-full" || code === "unreachable" ? code : "not-found");
    }
    this.#signaling = signaling;

    const peer = PeerConnection.guest({
      secret,
      guestId: signaling.peerId,
      iceServers: signaling.iceServers,
      signal: (data) => signaling.send(data),
    });
    this.#peer = peer;

    signaling.on("message", (message) => {
      if (message.type === "signal") void peer.handle(message.data as SignalData);
      else if (message.type === "host-left" && !this.#channel) this.#fail("sender-left");
    });
    peer.on("fail", (reason) => this.#fail(reason));
    peer.on("open", (channel) => {
      this.#channel = channel;
      channel.on("chunk", (chunk) => {
        if (this.#state.status === "receiving") this.#chunks.push(chunk);
      });
      channel.on("message", (message) => this.#onMessage(message));
      channel.on("close", (reason) => {
        peer.close();
        if (this.#state.status === "receiving" && this.#state.bytes === this.#state.totalBytes) {
          return;
        }
        this.#fail(reason === "tampered" ? "verification-failed" : "sender-left");
      });
    });
  }

  async download(saver: Saver): Promise<void> {
    const channel = this.#channel;
    if (!channel || this.state.status !== "ready") return;

    this.#update({ status: "receiving" });
    channel.send({ type: "request" });

    let saved = 0;
    let acked = 0;
    try {
      for (const entry of this.#state.files) {
        const writer = (await saver.open(entry)).getWriter();
        try {
          for (let remaining = entry.size; remaining > 0;) {
            const { value: chunk, done } = await this.#chunks.next();
            const length = chunk?.byteLength ?? 0;
            if (done || length > remaining) throw new Error("Unexpected data");
            await writer.write(chunk);
            remaining -= length;
            saved += length;
            if (saved - acked >= ACK_INTERVAL_BYTES) {
              acked = saved;
              channel.send({ type: "ack", bytes: saved });
            }
            this.#update({ bytes: saved });
          }
          await writer.close();
        } catch (error) {
          await writer.abort(error).catch(() => {});
          throw error;
        }
      }
      await saver.finish();
      channel.send({ type: "ack", bytes: saved });
      channel.send({ type: "received" });
      this.#update({ status: "done" });
    } catch (error) {
      await saver.abort(error).catch(() => {});
      if (this.#state.status === "receiving") {
        channel.send({ type: "cancel" });
        this.#fail("save-failed");
      }
    }
  }

  cancel(): void {
    this.#channel?.send({ type: "cancel" });
    this.#fail("cancelled");
  }

  #onMessage(message: ControlMessage): void {
    if (message.type === "manifest" && this.#state.status === "connecting") {
      this.#signaling?.close();
      const files = [...this.#state.files, ...message.files];
      this.#update({
        status: message.more ? "connecting" : "ready",
        files,
        totalBytes: totalSize(files),
      });
    } else if (message.type === "cancel") {
      this.#fail("sender-left");
    }
  }

  #fail(error: ReceiveError): void {
    if (this.#state.status === "done" || this.#state.status === "failed") return;
    this.#update({ status: "failed", error });
    this.#chunks.fail(new Error(error));
    this.#signaling?.close();
    this.#peer?.close();
    this.#channel?.close();
  }

  #update(patch: Partial<ReceiveState>): void {
    this.#state = { ...this.#state, ...patch };
    this.emit("change", this.#state);
  }
}
