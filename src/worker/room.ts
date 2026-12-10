import { DurableObject } from "cloudflare:workers";
import {
  type ClientMessage,
  MAX_GUESTS,
  MAX_MESSAGE_BYTES,
  PING,
  PONG,
  type Role,
  type RoomError,
  type ServerMessage,
} from "../shared/signaling.ts";
import { getIceServers } from "./ice.ts";

interface Peer {
  role: Role;
  peerId: string;
}

export class Room extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG));
  }

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected a WebSocket upgrade", { status: 426 });
    }
    const role = new URL(request.url).searchParams.get("role");
    if (role !== "host" && role !== "guest") {
      return new Response("Unknown role", { status: 400 });
    }

    const { 0: client, 1: server } = new WebSocketPair();
    const error = this.admissionError(role);
    const peer: Peer = { role, peerId: crypto.randomUUID() };

    this.ctx.acceptWebSocket(server, [role]);
    server.serializeAttachment(peer);

    if (error) {
      send(server, { type: "error", code: error });
      server.close(4000, error);
    } else {
      const iceServers = await getIceServers(this.env);
      send(server, { type: "welcome", peerId: peer.peerId, iceServers });
      if (role === "guest") this.toHost({ type: "peer-joined", peerId: peer.peerId });
    }

    return new Response(null, { status: 101, webSocket: client });
  }

  override webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): void {
    if (typeof raw !== "string" || raw.length > MAX_MESSAGE_BYTES) return;

    let message: ClientMessage;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    if (message.type !== "signal") return;

    const from = peerOf(ws);
    const relayed: ServerMessage = { type: "signal", from: from.peerId, data: message.data };
    if (from.role === "guest") this.toHost(relayed);
    else if (message.to) this.toGuest(message.to, relayed);
  }

  override webSocketClose(ws: WebSocket): void {
    this.leave(ws);
  }

  override webSocketError(ws: WebSocket): void {
    this.leave(ws);
  }

  private leave(ws: WebSocket): void {
    const { role, peerId } = peerOf(ws);
    if (role === "host") {
      for (const guest of this.ctx.getWebSockets("guest")) {
        send(guest, { type: "host-left" });
        guest.close(1000, "host-left");
      }
    } else {
      this.toHost({ type: "peer-left", peerId });
    }
  }

  private admissionError(role: Role): RoomError | undefined {
    const hosts = this.ctx.getWebSockets("host").length;
    if (role === "host") return hosts > 0 ? "room-taken" : undefined;
    if (hosts === 0) return "room-not-found";
    if (this.ctx.getWebSockets("guest").length >= MAX_GUESTS) return "room-full";
    return undefined;
  }

  private toHost(message: ServerMessage): void {
    for (const host of this.ctx.getWebSockets("host")) send(host, message);
  }

  private toGuest(peerId: string, message: ServerMessage): void {
    const guest = this.ctx.getWebSockets("guest").find((ws) => peerOf(ws).peerId === peerId);
    if (guest) send(guest, message);
  }
}

function peerOf(ws: WebSocket): Peer {
  return ws.deserializeAttachment() as Peer;
}

function send(ws: WebSocket, message: ServerMessage): void {
  try {
    ws.send(JSON.stringify(message));
  } catch {}
}
