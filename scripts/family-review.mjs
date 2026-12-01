import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";

// Embed public build assets only. The shareable file never reads the local RSVP store.
const mimeTypes = {
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ics": "text/calendar",
};
const embedded = new Map();
function embedAssets(text) {
  // References from the built markup, stylesheet and album use root-relative paths.
  const assetPath =
    /(?<=["'`(])\/(?:[\w.-]+\/)*[\w.-]+\.(?:webp|svg|png|woff2?|ics)(?=["'`)])/g;
  return text.replace(assetPath, (path) => {
    if (!embedded.has(path)) {
      const bytes = readFileSync(join("dist", path));
      embedded.set(
        path,
        `data:${mimeTypes[extname(path)]};base64,${bytes.toString("base64")}`,
      );
    }
    return embedded.get(path);
  });
}
let html = readFileSync("dist/index.html", "utf8");
const scriptTag =
  /<script\b[^>]*\bsrc="(\/assets\/[\w.-]+\.js)"[^>]*><\/script>/g;
const styleTag = /<link\b[^>]*\bhref="(\/assets\/[\w.-]+\.css)"[^>]*>/g;
if (!html.match(scriptTag) || !html.match(styleTag))
  throw new Error("Build the website before creating the family copy.");
html = html
  .replace('<html lang="en">', '<html lang="en" data-family-review="offline">')
  .replace(
    scriptTag,
    (_, path) =>
      `<script type="module">${readFileSync(join("dist", path), "utf8").replace(/<\/script/gi, "<\\/script")}</script>`,
  )
  .replace(
    styleTag,
    (_, path) => `<style>${readFileSync(join("dist", path), "utf8")}</style>`,
  );
mkdirSync("family-review", { recursive: true });
const file = "family-review/Friedman and Singhal - Family Review.html";
writeFileSync(file, embedAssets(html));
console.log(
  `Family copy saved to ${file}. Open it in a browser. RSVP fields are preview-only.`,
);
