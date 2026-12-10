export const ROOM_ID_PATTERN = /^[A-Za-z0-9_-]{16}$/;
export const MAX_GUESTS = 16;
export const MAX_MESSAGE_BYTES = 64 * 1024;

export const PING = '{"type":"ping"}';
export const PONG = '{"type":"pong"}';

export type Role = "host" | "guest";

export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface ClientMessage {
  type: "signal";
  to?: string;
  data: unknown;
}

export type RoomError = "room-not-found" | "room-taken" | "room-full";

export type ServerMessage =
  | { type: "welcome"; peerId: string; iceServers: IceServer[] }
  | { type: "peer-joined"; peerId: string }
  | { type: "peer-left"; peerId: string }
  | { type: "signal"; from: string; data: unknown }
  | { type: "host-left" }
  | { type: "error"; code: RoomError };
