import { startReceiveFlow } from "./ui/receive-flow.ts";
import { startSendFlow } from "./ui/send-flow.ts";

console.log("Built by Aman · https://amanchand.com.np");

const secret = location.hash.slice(1);
if (secret) startReceiveFlow(secret);
else startSendFlow();

window.addEventListener("hashchange", () => location.reload());
