import test from "node:test";
import assert from "node:assert/strict";
import { lookup, backlink, canPublish, publicCopy } from "./notes.mjs";

test("backlinks use the same paths as following a link", () => {
  const resolve = lookup([
    "A/Title.md",
    "B/Title.md",
    "First steps.md",
    "A/Source.md",
  ]);
  assert.equal(resolve("B/Source.md", "Title"), "B/Title.md");
  assert.throws(() => resolve("Source.md", "Title"), /full path/);
  for (const [text, path] of [
    ["[[Title#Section|alias]]", "A/Title.md"],
    ["[See it](../B/Title.md)", "B/Title.md"],
    ["[Start](First%20steps.md#here)", "First steps.md"],
    ["[[First steps]]", "First steps.md"],
    ["[Intro](<../First steps.md>)", "First steps.md"],
  ])
    assert.equal(backlink("a " + text, "A/Source.md", path, resolve), 2);
  assert.equal(
    backlink("[[B/Title]]", "A/Source.md", "A/Title.md", resolve),
    -1,
  );
});

test("publish snapshots of explicitly selected Markdown only", () => {
  const note = { path: "Guide/Start.md", size: 80 };
  assert.equal(
    publicCopy(note, "---\r\nauthor: Test\r\n---\r\n# Guide\r\n"),
    "# Guide\r\n",
  );
  assert.equal(publicCopy(note, "# First steps"), "# First steps");
  for (const field of [
    "private: true",
    "Draft: yes",
    "publish: false",
    "visibility: private",
    "status: draft",
    "publish: 'no'",
  ])
    assert.throws(
      () => publicCopy(note, "---\n" + field + "\n---\nText"),
      /private/,
    );
  assert.throws(() => publicCopy(note, "---\nunfinished"));
  for (const path of [
    ".yhwh/settings",
    "test.pdf",
    "A/../b.md",
    "_private/post.md",
    "a/drafts/test.md",
    "private/one.md",
    "Note (cloud conflict 2026).md",
  ])
    assert.equal(canPublish({ ...note, path }), false, path);
});
