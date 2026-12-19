// Run via YHWH_TEST_BOX=1 python3 scripts/test-webdav.py. Playwright runs the
// actual shared sync code and XML parser. Each device has a separate directory.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { request } from "node:http";
import { dirname, join } from "node:path";
import { chromium } from "playwright";
import { safe, same } from "../box/sync.mjs";

const { root, host, port, auth } = JSON.parse(readFileSync(0));
const url = `https://${host}/dav/main/`;
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
const server = join(root, "spaces/main");
const first = join(root, "phone");
const second = join(root, "laptop");

function dav(method, name, headers = {}, body) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: "127.0.0.1",
        port,
        method,
        path: `/dav/main/${name.split("/").map(encodeURIComponent).join("/")}`,
        headers: {
          Host: host,
          "X-Forwarded-Proto": "https",
          Authorization: auth,
          ...headers,
        },
      },
      (res) => {
        const data = [];
        res.on("data", (chunk) => data.push(chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            etag: res.headers.etag,
            data: Buffer.concat(data),
          }),
        );
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

async function file(dir, path) {
  const info = await stat(join(dir, path)).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  return info?.isFile() ? { path, size: info.size, mtime: info.mtimeMs } : null;
}
async function write(dir, path, body) {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), body);
}
async function device(dir) {
  await mkdir(dir);
  const page = await browser.newPage();
  await page.evaluate(
    async (source) => {
      window.engine = await import(source);
      window.state = {};
    },
    "data:text/javascript;base64," +
      readFileSync(new URL("../box/sync.mjs", import.meta.url)).toString(
        "base64",
      ),
  );
  const hooks = { before: async () => {}, after: async () => {} };
  await page.exposeFunction("bridge", async (op, args) => {
    const { path, expected, method, headers, upload, download } = args;
    if (op === "list") {
      const files = [];
      for (const path of await readdir(dir, { recursive: true })) {
        const entry = await file(dir, path);
        if (entry) files.push(entry);
      }
      return files;
    }
    assert.ok(
      safe(path) ||
        path === "" ||
        ((method === "PROPFIND" || method === "MKCOL") &&
          path.endsWith("/") &&
          safe(path.slice(0, -1))),
    );
    async function checked(name) {
      const actual = await file(dir, name);
      if (!(expected === null && actual === null) && !same(expected, actual))
        throw Error("Local edit during transfer");
    }
    if (op === "remove") {
      await checked(path);
      return rm(join(dir, path));
    }
    if (op === "read") return readFile(join(dir, path), "base64");
    assert.equal(op, "dav");
    await hooks.before(method, path);
    if (upload) await checked(upload);
    const result = await dav(
      method,
      path,
      headers,
      upload ? await readFile(join(dir, upload)) : undefined,
    );
    await hooks.after(method, path);
    if (download && result.status === 200) {
      await checked(download);
      await write(dir, download, result.data);
      result.file = await file(dir, download);
    }
    return { ...result, data: result.data.toString("base64") };
  });
  return {
    hooks,
    run: () =>
      page.evaluate(
        (url) => window.engine.sync(window.bridge, window.state, { url }),
        url,
      ),
  };
}

try {
  const phone = await device(first),
    laptop = await device(second);
  const note = "Field notes/α #1.md";
  const read = (dir, path = note) => readFile(join(dir, path), "utf8");
  await write(first, note, "one");
  await write(first, ".yhwh/settings", "hidden");
  await phone.run();
  assert.equal(await read(server), "one");
  assert.equal(await file(server, ".yhwh/settings"), null);
  await laptop.run();
  assert.equal(await read(second), "one");
  assert.equal(await laptop.run(), 0);

  await write(first, note, "phone offline");
  await write(second, note, "laptop");
  await laptop.run();
  await phone.run();
  assert.equal(await read(server), "phone offline");
  const sibling = (await readdir(join(first, "Field notes"))).find((path) =>
    path.includes("cloud conflict"),
  );
  assert.ok(sibling);
  assert.equal(await read(first, `Field notes/${sibling}`), "laptop");
  await phone.run();
  await laptop.run();
  assert.equal(await read(second, `Field notes/${sibling}`), "laptop");

  await write(first, note, "new on phone");
  phone.hooks.before = async (method) => {
    if (method === "PUT")
      assert.equal(
        (await dav("PUT", note, {}, Buffer.from("browser"))).status,
        204,
      );
  };
  await assert.rejects(phone.run(), /412/);
  assert.equal(await read(server), "browser");
  assert.equal(await read(first), "new on phone");
  phone.hooks.before = async () => {};
  await phone.run();
  laptop.hooks.after = async (method, path) => {
    if (method === "GET" && path === note)
      await write(second, note, "editing locally");
  };
  await assert.rejects(laptop.run(), /Local edit during transfer/);
  assert.equal(await read(second), "editing locally");
  laptop.hooks.after = async () => {};
  await laptop.run();
  await laptop.run();
  await phone.run();

  const next = "Moved.md";
  await rename(join(first, note), join(first, next));
  phone.hooks.before = async (method) => {
    if (method === "PUT") throw Error("offline");
  };
  await assert.rejects(phone.run(), /offline/);
  assert.equal(await read(server), "editing locally");
  phone.hooks.before = async () => {};
  await phone.run();
  await laptop.run();
  assert.equal(await file(server, note), null);
  assert.equal(await file(second, note), null);
  assert.equal(await read(second, next), "editing locally");
  await rm(join(second, next));
  await laptop.run();
  await phone.run();
  assert.equal(await file(server, next), null);
  assert.equal(await file(first, next), null);
  console.log(
    "Browser sync with two device folders, conflicts, races, interrupted rename and deletion passed",
  );
} finally {
  await browser.close();
}
