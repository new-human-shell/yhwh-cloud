const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { createServer } = require("node:http");
const { once } = require("node:events");
const path = require("node:path");
const os = require("node:os");
const { bridge } = require("../bridge.cjs");
const { endpoint } = require("../dav.cjs");

const encode = (data) => Buffer.from(data).toString("base64");
async function fixture(t) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "cloud-home-"));
  const services = [];
  t.after(async () => {
    await Promise.all(services.map((service) => service.flush()));
    await fs.rm(home, { recursive: true, force: true });
  });
  const env = { PREFIX: path.join(home, "prefix") };
  await fs.mkdir(env.PREFIX);
  const documents = path.join(home, "Documents");
  const storage = { isEncryptionAvailable: () => false };
  const options = {
    home,
    env,
    documents,
    state: path.join(home, "state"),
    storage,
  };
  async function launch(...args) {
    const service = await bridge(options);
    await service.start(...args);
    services.push(service);
    const { active: box, boxes } = await service.request("boxes");
    const call = (method, args) => service.request(method, { box, ...args });
    return {
      call,
      box,
      folder: boxes.find((x) => x.id === box).path,
      flush: service.flush,
    };
  }
  return { home, env, options, launch };
}

test("PREFIX first, inherited defaults in shell order, home mirrored byte for byte", async (t) => {
  const { home, env, launch } = await fixture(t);
  const fallback = path.join(home, ".config/yhwh-cloud");
  const preferred = path.join(env.PREFIX, "etc/yhwh-cloud");
  const prefixes = ["user", "system"].map((name) => path.join(home, name));
  env.PREFIXES = [...prefixes, env.PREFIX].join(path.delimiter);
  for (const dir of [
    preferred,
    fallback,
    ...prefixes.map((x) => path.join(x, "etc/yhwh-cloud")),
  ]) {
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(
      path.join(dir, "settings"),
      `font=${path.basename(path.dirname(path.dirname(dir)))}`,
    );
  }
  const { call, flush } = await launch();
  assert.equal(
    (await call("boxes")).global,
    "font=system\nfont=user\nfont=prefix",
  );
  await call("global", { text: "font=mono\nsize=17\n" });
  await flush();
  for (const file of ["settings", "boxes", "active"]) {
    const a = path.join(preferred, file),
      b = path.join(fallback, file);
    assert.deepEqual(await fs.readFile(a), await fs.readFile(b));
    assert.notEqual((await fs.lstat(a)).ino, (await fs.lstat(b)).ino);
  }
  assert.equal((await call("boxes")).personal, "font=mono\nsize=17\n");
});

test("local settings, guarded edits, trash, box selection and relaunch", async (t) => {
  const { launch } = await fixture(t);
  const { call, folder, box, flush } = await launch();
  await call("configure", { text: "spellcheck=true\n" });
  assert.equal(
    await fs.readFile(path.join(folder, ".yhwh/settings"), "utf8"),
    "spellcheck=true\n",
  );
  const file = {
    path: "Notes/Day 1.md",
    data: encode("first"),
    expected: null,
  };
  const old = await call("write", file);
  await assert.rejects(call("write", file), /changed/);
  const now = await call("write", {
    ...file,
    data: encode("second"),
    expected: old,
  });
  await assert.rejects(
    call("remove", { path: file.path, expected: old }),
    /changed/,
  );
  await fs.symlink(os.tmpdir(), path.join(folder, "link"));
  await fs.symlink(path.join(folder, file.path), path.join(folder, "shortcut"));
  for (const invalid of [
    "../out",
    ".git/config",
    "/root",
    "A/./B",
    "link/leak",
    "shortcut",
  ]) {
    await assert.rejects(call("write", { path: invalid, data: file.data }));
  }
  assert.deepEqual(await call("list"), [now]);
  const next = await call("create", { name: "Revelation" });
  await call("select", { box: next.id });
  await flush();
  const restored = await launch();
  assert.equal(restored.folder, next.path);
  assert.equal(
    await restored.call("read", { box, path: file.path }),
    encode("second"),
  );
  await call("remove", { path: file.path, expected: now });
  assert.deepEqual(await call("list"), []);
  const trash = path.join(folder, ".yhwh/trash");
  assert.equal(
    await fs.readFile(
      path.join(trash, (await fs.readdir(trash))[0], file.path),
      "utf8",
    ),
    "second",
  );
});

test("DAV streams on loopback, never redirects, respects concurrent local changes", async (t) => {
  assert.throws(() => endpoint("http://example.org/dav/"));
  assert.throws(() => endpoint("https://user@example.org/dav/"));
  const { launch, home } = await fixture(t);
  const { call, flush } = await launch();
  const requests = [];
  const server = createServer(async (req, res) => {
    requests.push([req.method, req.url, req.headers]);
    if (req.url.endsWith("/redirect"))
      return res.writeHead(302, { Location: "/other" }).end();
    if (req.method === "PROPFIND") return res.writeHead(207).end("list");
    if (req.method === "PUT") {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      server.data = Buffer.concat(chunks);
      return res.writeHead(201).end();
    }
    res.writeHead(200, { ETag: '"version"' }).end(server.data);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/dav/Main/`;
  const account = { url, user: "writer", password: "test-only" };
  assert.deepEqual(await call("connect", account), { temporary: true });
  await flush();
  assert.ok(
    !(
      await fs.readFile(path.join(home, ".config/yhwh-cloud/clouds"), "utf8")
    ).includes(account.password),
  );
  assert.equal(
    (
      await call("dav", {
        method: "PROPFIND",
        path: "",
        headers: { depth: "1" },
      })
    ).data,
    encode("list"),
  );
  assert.equal(requests[0][2].depth, "1");
  assert.equal(
    requests[0][2].authorization,
    `Basic ${encode("writer:test-only")}`,
  );
  const file = "א #.mp4";
  const data = encode(Buffer.alloc(1 << 20, 0xab));
  const expected = await call("write", { path: file, data });
  assert.equal(
    (await call("dav", { method: "PUT", path: file, upload: file, expected }))
      .status,
    201,
  );
  assert.equal(requests[1][1], `/dav/Main/${encodeURIComponent(file)}`);
  assert.equal(
    (await call("dav", { method: "GET", path: file, compare: file, expected }))
      .equal,
    true,
  );
  const download = {
    method: "GET",
    path: file,
    download: "new.mp4",
    expected: null,
  };
  const result = await call("dav", download);
  assert.equal(result.etag, '"version"');
  assert.equal(result.data, "");
  assert.equal(result.file.size, expected.size);
  assert.equal(await call("read", { path: download.download }), data);
  await assert.rejects(call("dav", download), /changed/);
  await assert.rejects(call("dav", { method: "GET", path: "../other" }));
  assert.equal(
    (await call("dav", { method: "GET", path: "redirect" })).status,
    302,
  );
  assert.ok(requests.every((x) => x[1].startsWith("/dav/Main/")));
  await call("connect", { url: "" });
  assert.equal(await call("connection"), null);
  await flush();
});

test("El handoff asks for sign-in once and a missing drive is never listed as empty", async (t) => {
  const { home, options } = await fixture(t);
  const dir = path.join(home, "Horeb");
  await fs.mkdir(dir);
  const service = await bridge(options);
  await service.start(dir, "https://example.org/dav/box");
  await service.flush();
  const { active: box, connect } = await service.request("boxes");
  assert.equal(connect, "https://example.org/dav/box/");
  assert.equal((await service.request("boxes")).connect, undefined);
  assert.equal(await service.request("connection", { box }), null);
  await fs.rename(dir, dir + "-unmounted");
  await fs.mkdir(dir);
  await assert.rejects(service.request("list", { box }), /unavailable/);
});

test("snippets are box-local, sorted and editable with .yhwh taking precedence", async (t) => {
  const { launch } = await fixture(t);
  const { call, folder } = await launch();
  assert.deepEqual(await call("snippets"), []);
  const original = path.join(folder, ".obsidian/snippets");
  const local = path.join(folder, ".yhwh/snippets");
  for (const dir of [original, local]) await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(original, "type.css"), "p { color: green }");
  await fs.writeFile(path.join(local, "type.css"), "p { color: red }");
  await fs.writeFile(
    path.join(original, "a heading.css"),
    "h1 { color: teal }",
  );
  await fs.writeFile(path.join(local, "extra.txt"), "notes");
  await fs.writeFile(path.join(local, ".backup.css"), "backup");
  await fs.symlink(
    path.join(original, "type.css"),
    path.join(local, "shortcut.css"),
  );
  assert.deepEqual(await call("snippets"), [
    { name: "a heading", css: "h1 { color: teal }" },
    { name: "type", css: "p { color: red }" },
  ]);
  await fs.writeFile(path.join(local, "type.css"), "p { color: blue }");
  assert.equal((await call("snippets"))[1].css, "p { color: blue }");
  assert.deepEqual(await call("list"), []);
  await assert.rejects(call("read", { path: ".yhwh/snippets/type.css" }));
  const next = await call("create", { name: "Other" });
  await fs.symlink(original, path.join(next.path, ".yhwh/snippets"), "dir");
  assert.deepEqual(await call("snippets", { box: next.id }), []);
});
