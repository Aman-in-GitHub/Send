import type { Role } from "../../shared/signaling.ts";
import { Emitter } from "../lib/emitter.ts";
import type { ControlMessage } from "./protocol.ts";

type CloseReason = "closed" | "tampered";

const CONTROL = 0;
const CHUNK = 1;
const HIGH_WATER_BYTES = 8 * 1024 * 1024;
const LOW_WATER_BYTES = 1024 * 1024;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export class SecureChannel extends Emitter<{
  message: ControlMessage;
  chunk: Uint8Array<ArrayBuffer>;
  close: CloseReason;
}> {
  readonly #dc: RTCDataChannel;
  readonly #key: CryptoKey;
  readonly #localSide: number;
  readonly #remoteSide: number;
  #sent = 0n;
  #received = 0n;
  #sending: Promise<void> = Promise.resolve();
  #receiving: Promise<void> = Promise.resolve();
  readonly #abort = new AbortController();

  constructor(dc: RTCDataChannel, key: CryptoKey, side: Role) {
    super();
    this.#dc = dc;
    this.#key = key;
    this.#localSide = side === "host" ? 1 : 2;
    this.#remoteSide = side === "host" ? 2 : 1;

    dc.binaryType = "arraybuffer";
    dc.bufferedAmountLowThreshold = LOW_WATER_BYTES;
    dc.addEventListener("message", ({ data }) => this.#receive(data));
    dc.addEventListener("close", () => this.close());
  }

  get closed(): boolean {
    return this.#abort.signal.aborted;
  }

  send(message: ControlMessage): void {
    this.#enqueue(CONTROL, encoder.encode(JSON.stringify(message))).catch(() => {});
  }

  sendChunk(bytes: Uint8Array): Promise<void> {
    return this.#enqueue(CHUNK, bytes);
  }

  close(reason: CloseReason = "closed"): void {
    if (this.closed) return;
    this.#abort.abort();
    this.#dc.close();
    this.emit("close", reason);
  }

  #enqueue(kind: number, body: Uint8Array): Promise<void> {
    const task = this.#sending.then(async () => {
      if (this.closed) throw new Error("Channel closed");
      const plaintext = new Uint8Array(body.byteLength + 1);
      plaintext[0] = kind;
      plaintext.set(body, 1);
      const iv = nonce(this.#localSide, this.#sent++);
      const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, this.#key, plaintext);
      await this.#drain();
      this.#dc.send(ciphertext);
    });
    this.#sending = task.catch(() => {});
    return task;
  }

  #receive(data: ArrayBuffer): void {
    this.#receiving = this.#receiving.then(async () => {
      if (this.closed) return;
      try {
        const iv = nonce(this.#remoteSide, this.#received++);
        const plaintext = new Uint8Array(
          await crypto.subtle.decrypt({ name: "AES-GCM", iv }, this.#key, data),
        );
        const body = plaintext.subarray(1);
        if (plaintext[0] === CHUNK) this.emit("chunk", body);
        else this.emit("message", JSON.parse(decoder.decode(body)));
      } catch {
        this.close("tampered");
      }
    });
  }

  #drain(): Promise<void> {
    if (this.#dc.bufferedAmount <= HIGH_WATER_BYTES) return Promise.resolve();
    const { signal } = this.#abort;
    return new Promise((resolve) => {
      this.#dc.addEventListener("bufferedamountlow", () => resolve(), { once: true, signal });
      signal.addEventListener("abort", () => resolve(), { once: true });
    });
  }
}

function nonce(side: number, counter: bigint): Uint8Array<ArrayBuffer> {
  const iv = new Uint8Array(12);
  const view = new DataView(iv.buffer);
  view.setUint8(0, side);
  view.setBigUint64(4, counter);
  return iv;
}
