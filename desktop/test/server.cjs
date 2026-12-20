// Stand in for the HTTPS reverse proxy on loopback only. The backend, the
// account, its files, and the desktop editor are the production implementations.
const http = require("node:http");
const net = require("node:net");
const { randomBytes } = require("node:crypto");
const { spawn, execFileSync } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs/promises");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const assert = require("node:assert/strict");

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server.address().port;
}
async function until(fn) {
  for (let n = 0; n < 200; n++) {
    if (await fn()) return;
    await delay(100);
  }
  throw new Error("Cloud did not finish syncing.");
}

async function testServer({ binary, settings, page, folder, home }) {
  const root = path.join(home, "data");
  const space = path.join(root, "spaces/main");
  const user = "editor";
  const password = randomBytes(16).toString("hex");
  const env = { ...process.env, YHWH_WEBDAV: "1", SB_UPDATE_CHECK: "0" };
  const placeholder = net.createServer();
  const port = await listen(placeholder);
  placeholder.close();
  let offline = false;
  let stallNextPut = false;
  let stalled = false;
  const proxy = http.createServer(async (req, res) => {
    if (stallNextPut && req.method === "PUT" && req.url.endsWith("/First.md")) {
      stallNextPut = false;
      stalled = true;
      await delay(4500);
      stalled = false;
    }
    if (offline) return res.writeHead(503).end();
    const upload = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: req.url,
        method: req.method,
        headers: {
          ...req.headers,
          host: "notes.example.test",
          "x-forwarded-proto": "https",
        },
      },
      (response) => {
        res.writeHead(response.statusCode, response.headers);
        response.pipe(res);
      },
    );
    upload.on("error", () => res.writeHead(503).end());
    req.pipe(upload);
  });
  const url = `http://127.0.0.1:${await listen(proxy)}/dav/main/`;
  let server;
  try {
    execFileSync(binary, ["setup", root, "--admin", `${user}:${password}`], {
      env,
      stdio: "ignore",
    });
    await fs.mkdir(space, { recursive: true });
    await fs.writeFile(
      path.join(space, "Remote.md"),
      "# Hello from the server",
    );
    await fs.writeFile(
      path.join(root, "server.json"),
      JSON.stringify({ primaryUrl: "https://notes.example.test" }),
    );
    await fs.writeFile(
      path.join(root, "spaces.json"),
      JSON.stringify({
        main: {
          folder: "spaces/main",
          name: "Main",
          access: "none",
          binding: { prefix: "/main" },
          members: { [user]: { role: "write" } },
        },
      }),
    );
    server = spawn(binary, [root, "-L", "127.0.0.1", "-p", String(port)], {
      env,
      stdio: "ignore",
    });
    await until(
      async () => (await fetch(url, { method: "OPTIONS" })).status === 200,
    );
    await settings.getByLabel("WebDAV box URL").fill(url);
    await settings.getByLabel("Username").fill(user);
    await settings.getByLabel("Password").fill(password);
    await settings.getByRole("button", { name: "Connect and sync" }).click();
    await settings
      .getByText(/^Synced at/)
      .first()
      .waitFor();
    assert.match(
      await fs.readFile(path.join(space, "First.md"), "utf8"),
      /Local edit/,
    );
    assert.match(
      await fs.readFile(path.join(folder, "Remote.md"), "utf8"),
      /Hello from the server/,
    );
    // Deliberately hold a real WebDAV PUT in flight while typing into the
    // same document. The second save must reach disk before the first upload
    // continues. Both changes should eventually appear on the server.
    stallNextPut = true;
    await page.keyboard.press("Escape");
    const editor = page.getByLabel("Edit note");
    await editor.click();
    await page.keyboard.press("Control+End");
    await page.keyboard.insertText(" Start upload.");
    await until(() => stalled);
    const start = performance.now();
    await page.keyboard.insertText(" Saved while uploading.");
    const saved = async (dir) =>
      (await fs.readFile(path.join(dir, "First.md"), "utf8")).includes(
        "Saved while uploading.",
      );
    await until(() => saved(folder));
    assert.ok(stalled, "Local save waited for the 4.5 second PUT");
    assert.equal(await saved(space), false);
    console.log(
      "Local disk save took",
      Math.round(performance.now() - start),
      "ms during a stalled 4500 ms upload.",
    );
    await until(() => saved(space));
    offline = true;
    await page.keyboard.insertText(" Another offline edit.");
    await until(async () =>
      (await fs.readFile(path.join(folder, "First.md"), "utf8")).includes(
        "offline edit",
      ),
    );
    assert.doesNotMatch(
      await fs.readFile(path.join(space, "First.md"), "utf8"),
      /offline edit/,
    );
    await page.keyboard.press("Control+,");
    await settings.getByRole("button", { name: "Sync", exact: true }).click();
    await settings.getByRole("button", { name: "Sync now" }).click();
    await settings.getByText(/503/).first().waitFor();
    offline = false;
    await settings.getByRole("button", { name: "Sync now" }).click();
    await settings
      .getByText(/^Synced at/)
      .first()
      .waitFor();
    assert.match(
      await fs.readFile(path.join(space, "First.md"), "utf8"),
      /offline edit/,
    );
    await settings.getByRole("button", { name: /^Remove cloud from/ }).click();
    await settings
      .getByRole("button", { name: "Disconnect", exact: true })
      .click();
    await settings.getByText(/^Genesis · Local only/).waitFor();
    console.log(
      "Desktop, account server, offline edit and WebDAV reconnect passed.",
    );
  } catch (error) {
    console.error(await settings.innerText({ timeout: 1000 }).catch(() => ""));
    throw error;
  } finally {
    proxy.close();
    if (server?.exitCode === null) {
      server.kill();
      await once(server, "exit");
    }
  }
}

module.exports = { testServer };
