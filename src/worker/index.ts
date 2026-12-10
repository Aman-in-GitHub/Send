import { handle } from "@astrojs/cloudflare/handler";
import { ROOM_ID_PATTERN } from "../shared/signaling.ts";

export { Room } from "./room.ts";

const ROOM_ROUTE = "/api/room/";

const worker: ExportedHandler<Env> = {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);

    if (pathname.startsWith(ROOM_ROUTE)) {
      const roomId = pathname.slice(ROOM_ROUTE.length);
      if (!ROOM_ID_PATTERN.test(roomId)) return new Response("Not found", { status: 404 });
      return ctx.exports.Room.getByName(roomId).fetch(request);
    }

    return handle(request, env, ctx);
  },
};

export default worker;
