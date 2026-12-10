import type { IceServer } from "../shared/signaling.ts";

const STUN: IceServer = { urls: ["stun:stun.cloudflare.com:3478"] };
const CREDENTIAL_TTL_SECONDS = 24 * 60 * 60;
const TURN_TIMEOUT_MS = 5000;

export async function getIceServers(env: Env, roomId: string): Promise<IceServer[]> {
  const { TURN_KEY_ID: keyId, TURN_KEY_API_TOKEN: token } = env;
  if (!keyId || !token) return [STUN];

  try {
    const response = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${keyId}/credentials/generate-ice-servers`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ttl: CREDENTIAL_TTL_SECONDS, customIdentifier: roomId }),
        signal: AbortSignal.timeout(TURN_TIMEOUT_MS),
      },
    );
    if (!response.ok) throw new Error(`TURN API responded ${response.status}`);
    const { iceServers } = await response.json<{ iceServers: IceServer[] }>();
    return iceServers;
  } catch (error) {
    console.error("Falling back to STUN only:", error);
    return [STUN];
  }
}
