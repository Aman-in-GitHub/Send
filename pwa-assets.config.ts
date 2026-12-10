import { defineConfig } from "@vite-pwa/assets-generator/config";

const onBlue = { padding: 0, resizeOptions: { background: "#1d60f7" } };

export default defineConfig({
  images: ["public/favicon.svg"],
  preset: {
    transparent: { sizes: [192, 512], padding: 0, favicons: [[48, "favicon.ico"]] },
    maskable: { sizes: [512], ...onBlue, padding: 0.12 },
    apple: { sizes: [180], ...onBlue },
  },
});
