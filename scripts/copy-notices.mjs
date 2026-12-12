// Copies the licence texts of client-bundled third-party assets into dist/client/licenses (run after `vite build`).
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";

const out = path.resolve("dist/client/licenses");
mkdirSync(out, { recursive: true });
const sources = {
  "react.LICENSE.txt": "node_modules/react/LICENSE",
  "react-dom.LICENSE.txt": "node_modules/react-dom/LICENSE",
  "scheduler.LICENSE.txt": "node_modules/scheduler/LICENSE",
  "zod.LICENSE.txt": "node_modules/zod/LICENSE",
  "inter.OFL.txt": "node_modules/@fontsource-variable/inter/LICENSE",
  "cormorant-garamond.OFL.txt": "node_modules/@fontsource/cormorant-garamond/LICENSE",
  "ibm-plex-mono.OFL.txt": "node_modules/@fontsource/ibm-plex-mono/LICENSE",
  "material-symbols.Apache-2.0.txt": "node_modules/@material-symbols/svg-400/LICENSE",
};
let missing = 0;
for (const [name, src] of Object.entries(sources)) {
  if (!existsSync(src)) {
    console.error(`Missing licence file: ${src}`);
    missing++;
    continue;
  }
  copyFileSync(src, path.join(out, name));
}
copyFileSync("THIRD_PARTY_NOTICES.md", path.join(out, "THIRD_PARTY_NOTICES.md"));
if (missing) process.exit(1);
console.log(`Copied ${Object.keys(sources).length} licence texts to dist/client/licenses`);
