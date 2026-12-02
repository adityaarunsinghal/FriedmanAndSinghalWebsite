import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { siteViews } from "./scripts/site-views.mjs";
import { localRsvp } from "./server/rsvp.mjs";

export default defineConfig({
  plugins: [
    siteViews(),
    localRsvp(),
    {
      name: "public-rsvp-url",
      configResolved(config) {
        const value = config.env.VITE_RSVP_URL?.trim();
        if (config.mode !== "pages" || !value) return;
        const url = new URL(value);
        if (url.protocol !== "https:" || url.username || url.password) {
          throw new Error("RSVP_URL must be the public HTTPS responder URL.");
        }
      },
    },
  ],
  build: {
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL("./index.html", import.meta.url)),
        private: fileURLToPath(
          new URL("./private/index.html", import.meta.url),
        ),
      },
    },
  },
  server: {
    host: "127.0.0.1",
    cors: false,
    watch: { ignored: ["**/.local/**"] },
    fs: {
      // Setting deny replaces Vite's defaults. Keep them alongside the project exclusions.
      deny: [
        ".env",
        ".env.*",
        "*.{crt,pem,key,p12,pfx,cer,der}",
        ".npmrc",
        ".yarnrc.yml",
        "**/.git/**",
        "**/.local/**",
        ".DS_Store",
        "*.sqlite",
        "*.sqlite-*",
      ],
    },
  },
});
