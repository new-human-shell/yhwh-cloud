import { build } from "esbuild";
import { compile } from "sass";
import {
  mkdirSync, copyFileSync, readdirSync, readFileSync, writeFileSync,
} from "node:fs";
const out = "dist/box";
mkdirSync(out, { recursive: true });
for (const name of readdirSync("box/fonts"))
  copyFileSync("box/fonts/" + name, out + "/" + name);
for (const name of ["favicon.svg", "wadi-el-hol.png", "sinai.png", "exodus-sinai.jpg"])
  copyFileSync("client/images/" + name, out + "/" + name);
// Use the same offline Inter faces and Unicode ranges as the web editor.
for (const name of readdirSync("client/fonts"))
  if (name.startsWith("InterVariable-") || name === "LICENSE-Inter.txt")
    copyFileSync("client/fonts/" + name, out + "/" + name);
copyFileSync("box/index.html", out + "/index.html");
writeFileSync(
  out + "/box.css",
  compile("client/styles/_inter.scss").css + "\n" + readFileSync("box/box.css", "utf8"),
);
const snippets = Object.fromEntries(
  readdirSync("box/snippets")
    .filter((f) => f.endsWith(".css"))
    .sort()
    .map((file) => [
      file.slice(0, -4),
      readFileSync("box/snippets/" + file, "utf8"),
    ]),
);
const icons = Object.fromEntries(
  "panel-left panel-right files file-text file-plus folder-open folder-plus folder settings search command calendar-days list list-checks list-ordered bold italic link code heading image paperclip book-open pencil chevron-right chevron-left chevron-down chevrons-up-down plus x arrow-left arrow-right arrow-up-right more-horizontal home cloud cloud-check cloud-off cloud-upload refresh-cw check circle-alert box boxes archive palette text-cursor-input keyboard globe send git-branch undo-2 redo-2 hash trash-2 file-pen-line copy history eye columns-2 menu terminal square-pen hard-drive bookmark layout-list sliders-horizontal strikethrough highlighter brackets external-link audio-lines file video circle-help sun moon arrow-down-to-line ellipsis-vertical chevron-up clock file-image file-video"
    .split(" ")
    .map((name) => [
      name,
      readFileSync("node_modules/lucide-static/icons/" + name + ".svg", "utf8"),
    ]),
);
await build({
  entryPoints: ["box/main.jsx"],
  bundle: true,
  jsx: "automatic",
  jsxImportSource: "preact",
  outfile: out + "/box.js",
  minify: true,
  target: "chrome100",
  define: { ICONS: JSON.stringify(icons), SNIPPETS: JSON.stringify(snippets) },
});
copyFileSync("box/sync.html", out + "/sync.html");
await build({
  entryPoints: ["box/background.mjs"],
  bundle: true,
  outfile: out + "/sync.js",
  minify: true,
  target: "chrome100",
});
