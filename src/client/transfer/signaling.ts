import {
  type ClientMessage,
  type IceServer,
  PING,
  type Role,
  type RoomError,
  type ServerMessage,
} from "../../shared/signaling.ts";
import { Emitter } from "../lib/emitter.ts";

const KEEPALIVE_MS = 25_000;
const PONG_TIMEOUT_MS = 8_000;
const HANDSHAKE_TIMEOUT_MS = 10_000;

export class SignalingError extends Error {
  constructor(readonly code: RoomError | "unreachable") {
    super(`Signaling failed: ${code}`);
  }
}

export class Signaling extends Emitter<{ message: ServerMessage; close: undefined }> {
  readonly peerId: string;
  readonly iceServers: IceServer[];
  readonly #ws: WebSocket;
  readonly #keepalive: ReturnType<typeof setInterval>;
  #pongTimeout: ReturnType<typeof setTimeout> | undefined;
  #ended = false;

  static connect(roomId: string, role: Role, hostKey = ""): Promise<Signaling> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`/api/room/${roomId}?role=${role}&key=${hostKey}`);
      const handshake = new AbortController();
      const { signal } = handshake;
      const timer = setTimeout(() => {
        handshake.abort();
        ws.close();
        reject(new SignalingError("unreachable"));
      }, HANDSHAKE_TIMEOUT_MS);
      signal.addEventListener("abort", () => clearTimeout(timer));
      ws.addEventListener(
        "message",
        ({ data }) => {
          const message = parse(data);
          if (message?.type === "welcome") {
            handshake.abort();
            resolve(new Signaling(ws, message));
          } else if (message?.type === "error") {
            handshake.abort();
            reject(new SignalingError(message.code));
          }
        },
        { signal },
      );
      ws.addEventListener(
        "close",
        () => {
          handshake.abort();
          reject(new SignalingError("unreachable"));
        },
        { signal },
      );
    });
  }

  private constructor(ws: WebSocket, welcome: Extract<ServerMessage, { type: "welcome" }>) {
    super();
    this.#ws = ws;
    this.peerId = welcome.peerId;
    this.iceServers = welcome.iceServers;
    this.#keepalive = setInterval(() => this.check(), KEEPALIVE_MS);

    ws.addEventListener("message", ({ data }) => {
      clearTimeout(this.#pongTimeout);
      const message = parse(data);
      if (message) this.emit("message", message);
    });
    ws.addEventListener("close", () => this.#lost());
  }

  get open(): boolean {
    return this.#ws.readyState === WebSocket.OPEN;
  }

  check(): void {
    if (!this.open) return this.#lost();
    this.#ws.send(PING);
    clearTimeout(this.#pongTimeout);
    this.#pongTimeout = setTimeout(() => this.#lost(), PONG_TIMEOUT_MS);
  }

  send(data: unknown, to?: string): void {
    if (!this.open) return;
    const message: ClientMessage = to ? { type: "signal", to, data } : { type: "signal", data };
    this.#ws.send(JSON.stringify(message));
  }

  close(): void {
    this.#ended = true;
    clearInterval(this.#keepalive);
    clearTimeout(this.#pongTimeout);
    this.#ws.close(1000);
  }

  #lost(): void {
    if (this.#ended) return;
    this.close();
    this.emit("close", undefined);
  }
}

function parse(data: unknown): ServerMessage | undefined {
  if (typeof data !== "string") return undefined;
  try {
    const message = JSON.parse(data) as ServerMessage | { type: "pong" };
    return message.type === "pong" ? undefined : message;
  } catch {
    return undefined;
  }
}
