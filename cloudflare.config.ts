import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./src/worker/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "send",
    domains: ["send.amanchand.com.np"],
    compatibilityDate: "2026-12-01",
    entrypoint,
    exports: {
      Room: exports.durableObject({ storage: "sqlite" }),
    },
    env: {
      TURN_KEY_ID: bindings.secret(),
      TURN_KEY_API_TOKEN: bindings.secret(),
    },
    observability: {
      enabled: true,
    },
  },
});
