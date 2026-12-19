import { mkdir, readFile, writeFile, copyFile } from "node:fs/promises";
import { resolve } from "node:path";
import sharp from "sharp";

// Pin each installation to exactly one Recall instance. Never ship secrets.
const target = new URL(process.argv[2] || "http://127.0.0.1:3127");
const local =
  target.protocol === "http:" &&
  ["localhost", "127.0.0.1"].includes(target.hostname);
if (
  (!local && target.protocol !== "https:") ||
  target.href !== target.origin + "/" ||
  target.hostname === "chatgpt.com"
)
  throw Error(
    "Use an HTTPS Recall origin or an HTTP loopback server without a path or credentials.",
  );
const folder = resolve(
  "dist",
  local ? "recall-local-" + target.port : "recall-" + target.hostname,
);
await mkdir(folder, { recursive: true });
const icons = {};
for (const size of [16, 32, 48, 128, 256, 512]) {
  const name = "icon-" + size + ".png";
  icons[size] = name;
  await sharp("public/mark.svg")
    .resize(size)
    .png()
    .toFile(resolve(folder, name));
}
const manifest = {
  manifest_version: 3,
  name: local ? "Import to Recall (local)" : "Import to Recall",
  description:
    "Import a ChatGPT conversation, selected passage or webpage into " +
    target.origin +
    " for draft study questions.",
  version: "1.1.0",
  permissions: ["activeTab", "scripting"],
  action: { default_title: "Import to Recall" },
  icons,
  background: { service_worker: "background.js" },
  content_scripts: [
    { matches: ["https://chatgpt.com/*"], js: ["chat.js"] },
    // Match patterns cannot restrict the port. The receiver also checks the exact origin.
    {
      matches: [target.protocol + "//" + target.hostname + "/*"],
      js: ["receive.js"],
      run_at: "document_start",
    },
  ],
};
await writeFile(
  resolve(folder, "manifest.json"),
  JSON.stringify(manifest, null, 2) + "\n",
);
for (const file of ["chat.js", "page.js"])
  await copyFile(resolve("extension", file), resolve(folder, file));
for (const file of ["receive.js", "background.js"]) {
  const script = await readFile(resolve("extension", file), "utf8");
  await writeFile(
    resolve(folder, file),
    script.replaceAll('"RECALL_ORIGIN"', JSON.stringify(target.origin)),
  );
}
console.log(folder);
