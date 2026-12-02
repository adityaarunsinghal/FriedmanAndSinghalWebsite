import crypto from "node:crypto";
import fs from "node:fs";

// Google address metadata is CC BY 4.0; see public/licenses/address-data.md.
fs.mkdirSync(".local/address-rules", { recursive: true });
const base = "https://chromium-i18n.appspot.com/ssl-address/data";
async function get(url) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await fetch(url);
    if (response.ok) return response.json();
    if (attempt === 2 || ![429, 500, 502, 503, 504].includes(response.status))
      throw Error(`${url}: ${response.status}`);
    await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
  }
}
const root = await get(base);
const codes = root.countries.split("~");
const names = new Intl.DisplayNames(["en"], { type: "region" });
const rules = {};
let next = 0;
await Promise.all(
  Array.from({ length: 8 }, async () => {
    while (next < codes.length) {
      const code = codes[next++];
      if (!/^[A-Z]{2}$/.test(code)) throw Error("Invalid country code");
      const data = await get(`${base}/${code}`);
      rules[code] = {
        name: names.of(code) || data.name || code,
        require: (data.require ?? "AC").replace(/[^ACSZ]/g, ""),
        fmt: data.fmt ?? "%N%n%O%n%A%n%C",
        ...(data.zip ? { zip: data.zip } : {}),
        ...(data.state_name_type
          ? { state_name_type: data.state_name_type }
          : {}),
        ...(data.zip_name_type ? { zip_name_type: data.zip_name_type } : {}),
        ...(data.locality_name_type
          ? { locality_name_type: data.locality_name_type }
          : {}),
      };
    }
  }),
);
const sorted = Object.fromEntries(
  Object.entries(rules).sort(([a], [b]) => a.localeCompare(b)),
);
const json = `${JSON.stringify(sorted, null, 2)}\n`;
fs.writeFileSync("src/address-rules.json", json);
fs.writeFileSync(
  ".local/address-rules/receipt.json",
  `${JSON.stringify(
    {
      source: base,
      fetchedAt: new Date().toISOString(),
      countries: codes.length,
      sha256: crypto.createHash("sha256").update(json).digest("hex"),
      defaults: { require: "AC", fmt: "%N%n%O%n%A%n%C" },
    },
    null,
    2,
  )}\n`,
);
console.log(`Saved ${codes.length} country address rules.`);
