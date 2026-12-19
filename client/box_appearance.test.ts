// @vitest-environment happy-dom
import { expect, test } from "vitest";
import {
  noteClasses,
  parseBoxSettings,
  scopedSnippets,
} from "./box_appearance.ts";

test("reads only well-formed presentation defaults", () => {
  expect(parseBoxSettings("size 18").editorSize).toBe(18);
  expect(
    parseBoxSettings(
      "# comment\nfont-size=20\nfont-size\t21\r\nline-width=760\nsnippets=off\nmode\tsamuel\n",
    ),
  ).toEqual({
    editorSize: 21,
    width: 760,
    mode: "samuel",
    snippets: false,
  });
  expect(
    parseBoxSettings("font-size=-99\nmode=oops\nline-width=800px; color: red"),
  ).toEqual({
    editorSize: undefined,
    width: undefined,
    mode: undefined,
    snippets: true,
  });
});

test("note class lists support both YAML lists and comma-separated strings", () => {
  expect(
    noteClasses(["font-mono", null, "large-text", "cm-active", "x>"]),
  ).toBe("font-mono large-text");
  expect(noteClasses("font-serif, phn")).toBe("font-serif phn");
});

test("the imported sheet is scoped to notes, excludes URL-bearing properties and at-rules", () => {
  const sheet = scopedSnippets({
    "ld.css":
      ":root { --red: #e06666; } .red, h1 { color: var(--red) !important; background-image: url('http://invalid.example'); position: fixed; } @font-face {font-family:test; src:url(test.woff)}",
  });
  const css = Array.from(sheet.cssRules)
    .map((rule) => rule.cssText)
    .join("\n");
  expect(css).toContain(".yc-document");
  expect(css).toContain("#sb-editor");
  expect(css).toContain("--red");
  expect(css).toContain("important");
  expect(css).not.toMatch(/url|font-face|fixed|:root/);
});
