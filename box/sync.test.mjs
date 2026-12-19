import test from "node:test";
import assert from "node:assert/strict";
import { sync, encode, decode, safe, parseListing } from "./sync.mjs";
import { DOMParser } from "@xmldom/xmldom";

globalThis.DOMParser = DOMParser;
const url = "https://notes.test/dav/one/";
const root =
  "<D:response><D:href>/dav/one/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>";
function multistatus(body) {
  return '<D:multistatus xmlns:D="DAV:">' + body + "</D:multistatus>";
}
function row(path, etag) {
  return (
    "<D:response><D:href>/dav/one/" +
    encodeURIComponent(path) +
    "</D:href><D:propstat><D:prop><D:getetag>" +
    etag +
    "</D:getetag></D:prop></D:propstat></D:response>"
  );
}
test("DAV XML preserves Unicode paths, quotes and collection boundaries", () => {
  const path = "零 & 𐤉𐤄 #1.md";
  const [folder, entry] = parseListing(
    multistatus(root + row(path, '"v1"')),
    url,
  );
  assert.equal(folder.directory, true);
  assert.deepEqual(entry, {
    directory: false,
    path: "/dav/one/" + path,
    etag: '"v1"',
  });
  assert.equal(decode(encode(path)), path);
  for (const path of [
    "../other",
    "a/.git/config",
    "a/.yhwh/settings",
    "/absolute",
    "b\\c",
    "a//b",
  ])
    assert.equal(safe(path), false);
});
test("incomplete DAV listings never remove a local note", async () => {
  const file = { path: "precious.md", size: 50, mtime: 1 };
  for (const body of [
    "",
    row("precious.md", ""),
    root + row("precious.md", 'W/"etag"'),
  ]) {
    const calls = [];
    const request = async (method, args) => {
      calls.push(args.method || method);
      return method === "list"
        ? [file]
        : { status: 207, data: encode(multistatus(body)) };
    };
    await assert.rejects(
      sync(request, { "/precious.md": { ...file, etag: '"v1"' } }, { url }),
    );
    assert.deepEqual(calls, ["list", "PROPFIND"]);
  }
});
test("repeat sync skips a large matching file and never serializes its bytes", async () => {
  const file = { path: "clip.mp4", size: 95_000_000, mtime: 1 };
  const calls = [];
  const request = async (method, args) => {
    calls.push(args.method || method);
    if (method === "list") return [file];
    if (args.method === "PROPFIND")
      return {
        status: 207,
        data: encode(multistatus(root + row(file.path, '"hash"'))),
      };
    assert.equal(args.compare, file.path);
    return { status: 200, equal: true };
  };
  const state = {};
  await sync(request, state, { url, compare: true });
  await sync(request, state, { url, compare: true });
  assert.deepEqual(calls, ["list", "PROPFIND", "GET", "list", "PROPFIND"]);
});
test("large deletion batches stop before any destructive request", async () => {
  const files = Array.from({ length: 11 }, (_, i) => ({
    path: i + ".md",
    size: i,
    mtime: 1,
  }));
  const state = Object.fromEntries(
    files.map((file) => ["/" + file.path, { ...file, etag: '"hash"' }]),
  );
  const calls = [];
  const request = async (method, args) => {
    calls.push(args.method || method);
    if (method === "list") return files;
    return { status: 207, data: encode(multistatus(root)) };
  };
  await assert.rejects(sync(request, state, { url }), /Review 11/);
  assert.deepEqual(calls, ["list", "PROPFIND"]);
});
test("deletion review can reject a changed batch before any removal", async () => {
  const file = { path: "local.md", size: 12, mtime: 1 };
  const state = {
    "/local.md": { ...file, etag: '"local"' },
    "/remote.md": { etag: '"remote"' },
  };
  const calls = [];
  const request = async (method, args) => {
    if (method === "list") return [file];
    if (args.method === "PROPFIND")
      return { status: 207, data: encode(multistatus(root + row("remote.md", '"remote"'))) };
    calls.push([args.method || method, args.path]);
    return { status: 204 };
  };
  let batch;
  const reviewDeletes = (items) => {
    if (!batch) {
      batch = items;
      return false;
    }
    assert.deepEqual(items, batch);
    return true;
  };
  await assert.rejects(
    sync(request, state, { url, reviewDeletes, confirmDeletes: true }),
    /Review 2/,
  );
  assert.deepEqual(calls, []);
  assert.equal(batch[0].file, file);
  assert.equal(batch[1].etag, '"remote"');
  await sync(request, state, { url, reviewDeletes, maxDeletes: 0 });
  assert.deepEqual(calls, [["remove", "local.md"], ["DELETE", "remote.md"]]);
  assert.deepEqual(state, {});
});
