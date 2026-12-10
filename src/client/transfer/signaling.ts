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

  static connect(roomId: string, role: Role): Promise<Signaling> {
    const url = new URL(`/api/room/${roomId}`, location.href);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("role", role);

    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      const handshake = new AbortController();
      const { signal } = handshake;
      ws.addEventListener(
        "message",
        ({ data }) => {
          const message = parse(data);
          if (message?.type === "welcome") {
            handshake.abort();
            resolve(new Signaling(ws, message));
          } else if (message?.type === "error") {
            reject(new SignalingError(message.code));
          }
        },
        { signal },
      );
      ws.addEventListener("close", () => reject(new SignalingError("unreachable")), { signal });
    });
  }

  private constructor(ws: WebSocket, welcome: Extract<ServerMessage, { type: "welcome" }>) {
    super();
    this.#ws = ws;
    this.peerId = welcome.peerId;
    this.iceServers = welcome.iceServers;
    this.#keepalive = setInterval(() => ws.send(PING), KEEPALIVE_MS);

    ws.addEventListener("message", ({ data }) => {
      const message = parse(data);
      if (message) this.emit("message", message);
    });
    ws.addEventListener("close", () => {
      clearInterval(this.#keepalive);
      this.emit("close", undefined);
    });
  }

  get open(): boolean {
    return this.#ws.readyState === WebSocket.OPEN;
  }

  send(data: unknown, to?: string): void {
    if (!this.open) return;
    const message: ClientMessage = to ? { type: "signal", to, data } : { type: "signal", data };
    this.#ws.send(JSON.stringify(message));
  }

  close(): void {
    clearInterval(this.#keepalive);
    this.#ws.close(1000);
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
