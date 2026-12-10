import { handle } from "@astrojs/cloudflare/handler";
import { ROOM_ID_PATTERN } from "../shared/signaling.ts";

export { Room } from "./room.ts";

const ROOM_ROUTE = "/api/room/";

const worker: ExportedHandler<Env> = {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname.startsWith(ROOM_ROUTE)) {
      const roomId = url.pathname.slice(ROOM_ROUTE.length);
      if (!ROOM_ID_PATTERN.test(roomId)) return new Response("Not found", { status: 404 });
      if (request.headers.get("Upgrade") !== "websocket") {
        return new Response("Expected a WebSocket upgrade", { status: 426 });
      }
      const role = url.searchParams.get("role");
      if (role !== "host" && role !== "guest") return new Response("Unknown role", { status: 400 });
      return ctx.exports.Room.getByName(roomId).fetch(request);
    }

    return handle(request, env, ctx);
  },
};

export default worker;
