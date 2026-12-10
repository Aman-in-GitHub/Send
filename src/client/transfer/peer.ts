import type { IceServer, Role } from "../../shared/signaling.ts";
import { Emitter } from "../lib/emitter.ts";
import { SecureChannel } from "./channel.ts";
import { type LinkSecret, randomBytes, toBase64Url } from "./crypto.ts";
import { MAX_CHUNK_BYTES, MESSAGE_OVERHEAD_BYTES, SAFE_CHUNK_BYTES } from "./protocol.ts";

export type SignalData =
  | { kind: "offer"; sdp: string; salt: string; mac: string }
  | { kind: "answer"; sdp: string; mac: string }
  | { kind: "candidate"; candidate: RTCIceCandidateInit };

export type PeerFailure = "connection-failed" | "verification-failed";

export interface PeerOptions {
  secret: LinkSecret;
  guestId: string;
  iceServers: IceServer[];
  signal: (data: SignalData) => void;
}

const CONNECT_TIMEOUT_MS = 30_000;

export class PeerConnection extends Emitter<{ open: SecureChannel; fail: PeerFailure }> {
  readonly #pc: RTCPeerConnection;
  readonly #options: PeerOptions;
  readonly #timeout: ReturnType<typeof setTimeout>;
  #salt = "";
  #pendingCandidates: RTCIceCandidateInit[] = [];
  #done = false;

  static host(options: PeerOptions): PeerConnection {
    const peer = new PeerConnection(options);
    peer.#offer().catch(() => peer.#fail("connection-failed"));
    return peer;
  }

  static guest(options: PeerOptions): PeerConnection {
    return new PeerConnection(options);
  }

  private constructor(options: PeerOptions) {
    super();
    this.#options = options;
    this.#pc = new RTCPeerConnection({ iceServers: options.iceServers });
    this.#timeout = setTimeout(() => this.#fail("connection-failed"), CONNECT_TIMEOUT_MS);

    this.#pc.addEventListener("icecandidate", ({ candidate }) => {
      if (candidate) options.signal({ kind: "candidate", candidate: candidate.toJSON() });
    });
    this.#pc.addEventListener("connectionstatechange", () => {
      if (this.#pc.connectionState === "failed") this.#fail("connection-failed");
    });
  }

  get chunkSize(): number {
    const limit = this.#pc.sctp?.maxMessageSize ?? SAFE_CHUNK_BYTES;
    return Math.min(MAX_CHUNK_BYTES, limit) - MESSAGE_OVERHEAD_BYTES;
  }

  async handle(data: SignalData): Promise<void> {
    if (this.#done) return;
    if (data.kind === "candidate") {
      if (this.#pc.remoteDescription) await this.#addCandidate(data.candidate);
      else this.#pendingCandidates.push(data.candidate);
      return;
    }
    try {
      if (data.kind === "offer" && !this.#pc.remoteDescription) await this.#answer(data);
      if (data.kind === "answer" && this.#pc.signalingState === "have-local-offer") {
        await this.#accept(data);
      }
    } catch {
      this.#fail("connection-failed");
    }
  }

  close(): void {
    this.#done = true;
    clearTimeout(this.#timeout);
    this.#pc.close();
  }

  async #offer(): Promise<void> {
    const { secret, guestId, signal } = this.#options;
    this.#salt = toBase64Url(randomBytes(16));
    this.#adopt(await secret.channelKey(this.#salt), "host");

    await this.#pc.setLocalDescription();
    const sdp = this.#pc.localDescription?.sdp ?? "";
    const mac = await secret.sign(offerText(guestId, this.#salt, sdp));
    signal({ kind: "offer", sdp, salt: this.#salt, mac });
  }

  async #answer({ sdp, salt, mac }: Extract<SignalData, { kind: "offer" }>): Promise<void> {
    const { secret, guestId, signal } = this.#options;
    if (!(await secret.verify(offerText(guestId, salt, sdp), mac))) {
      return this.#fail("verification-failed");
    }
    this.#adopt(await secret.channelKey(salt), "guest");
    await this.#setRemote({ type: "offer", sdp });

    await this.#pc.setLocalDescription();
    const answer = this.#pc.localDescription?.sdp ?? "";
    signal({
      kind: "answer",
      sdp: answer,
      mac: await secret.sign(answerText(guestId, salt, answer)),
    });
  }

  async #accept({ sdp, mac }: Extract<SignalData, { kind: "answer" }>): Promise<void> {
    const { secret, guestId } = this.#options;
    if (!(await secret.verify(answerText(guestId, this.#salt, sdp), mac))) {
      return this.#fail("verification-failed");
    }
    await this.#setRemote({ type: "answer", sdp });
  }

  async #setRemote(description: RTCSessionDescriptionInit): Promise<void> {
    await this.#pc.setRemoteDescription(description);
    for (const candidate of this.#pendingCandidates.splice(0)) {
      await this.#addCandidate(candidate);
    }
  }

  async #addCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    await this.#pc.addIceCandidate(candidate).catch(() => {});
  }

  #adopt(key: CryptoKey, side: Role): void {
    const dc = this.#pc.createDataChannel("send", { negotiated: true, id: 0 });
    const channel = new SecureChannel(dc, key, side);
    const open = () => {
      clearTimeout(this.#timeout);
      this.emit("open", channel);
    };
    dc.addEventListener("open", open, { once: true });
  }

  #fail(reason: PeerFailure): void {
    if (this.#done) return;
    this.close();
    this.emit("fail", reason);
  }
}

function offerText(guestId: string, salt: string, sdp: string): string {
  return `send/v1/offer\n${guestId}\n${salt}\n${sdp}`;
}

function answerText(guestId: string, salt: string, sdp: string): string {
  return `send/v1/answer\n${guestId}\n${salt}\n${sdp}`;
}
