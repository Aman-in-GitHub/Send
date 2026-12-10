import type { IceServer } from "../shared/signaling.ts";

const STUN: IceServer = { urls: "stun:stun.cloudflare.com:3478" };
const CREDENTIAL_TTL_SECONDS = 24 * 60 * 60;

export async function getIceServers(env: Env): Promise<IceServer[]> {
  const { TURN_KEY_ID: keyId, TURN_KEY_API_TOKEN: token } = env;
  if (!keyId || !token) return [STUN];

  try {
    const response = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${keyId}/credentials/generate-ice-servers`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ttl: CREDENTIAL_TTL_SECONDS }),
      },
    );
    if (!response.ok) throw new Error(`TURN API responded ${response.status}`);
    const { iceServers } = await response.json<{ iceServers: IceServer[] }>();
    return iceServers.map(withoutPort53).filter((server) => server.urls.length > 0);
  } catch (error) {
    console.error("Falling back to STUN only:", error);
    return [STUN];
  }
}

function withoutPort53(server: IceServer): IceServer {
  const urls = [server.urls].flat().filter((url) => !/:53(\?|$)/.test(url));
  return { ...server, urls };
}
