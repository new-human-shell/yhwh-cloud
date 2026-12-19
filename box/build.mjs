import { build } from "esbuild";
import { mkdirSync, copyFileSync, readdirSync, readFileSync } from "node:fs";
const out = "dist/box";
mkdirSync(out, { recursive: true });
for (const name of readdirSync("box/fonts"))
  copyFileSync("box/fonts/" + name, out + "/" + name);
for (const name of ["favicon.svg", "wadi-el-hol.png", "sinai.png"])
  copyFileSync("client/images/" + name, out + "/" + name);
for (const name of ["index.html", "box.css"])
  copyFileSync("box/" + name, out + "/" + name);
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
  "panel-left panel-right files file-text file-plus folder-open folder-plus folder settings search command calendar-days list list-checks list-ordered bold italic link code heading image paperclip book-open pencil chevron-right chevron-left chevron-down chevrons-up-down plus x arrow-left arrow-right arrow-up-right more-horizontal home cloud cloud-check cloud-off cloud-upload refresh-cw check circle-alert box boxes archive palette text-cursor-input keyboard globe send git-branch undo-2 redo-2 hash trash-2 file-pen-line copy history eye columns-2 menu terminal square-pen hard-drive bookmark layout-list sliders-horizontal strikethrough highlighter brackets external-link audio-lines file video circle-help sun moon"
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
