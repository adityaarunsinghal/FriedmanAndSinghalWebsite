import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Use installed Chrome. Rendering needs no service credentials or RSVP data.
const result = spawnSync(
  process.execPath,
  [
    "x",
    "--bun",
    "playwright@1.66.0-alpha-2026-11-18",
    "screenshot",
    "--channel=chrome",
    "--viewport-size=1200,630",
    "--wait-for-selector=html[data-ready]",
    new URL("./social-preview.html", import.meta.url).href,
    fileURLToPath(new URL("../public/wedding-preview-v1.png", import.meta.url)),
  ],
  { stdio: "inherit" },
);
if (result.error) throw result.error;
process.exit(result.status ?? 1);
