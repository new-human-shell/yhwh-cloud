// Run with a real display, or with a disposable Xvfb display on Linux.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const exec = require("node:util").promisify(
  require("node:child_process").execFile,
);
const { _electron: electron } = require("playwright");

(async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "cloud-electron-"));
  const folder = path.join(home, "A box");
  const env = {
    ...process.env,
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_CACHE_HOME: path.join(home, ".cache"),
    XDG_RUNTIME_DIR: home,
    PREFIX: path.join(home, "prefix"),
    PREFIXES: "",
  };
  delete env.ELECTRON_RUN_AS_NODE;
  let app;
  const errors = [];
  const executablePath = process.env.YHWH_ELECTRON || require("electron");
  const desktop = process.env.CLOUD_APP || path.resolve(__dirname, "..");
  async function launch(args) {
    app = await electron.launch({
      executablePath,
      args: [desktop, "--disable-gpu", ...args],
      timeout: 60000,
      env,
    });
    const page = await app.firstWindow({ timeout: 30000 });
    page.on("pageerror", (error) => errors.push(error.message));
    page.setDefaultTimeout(30000);
    await page.waitForFunction(
      () => !!document.querySelector("#app")?.textContent,
    );
    return page;
  }
  try {
    await fs.mkdir(env.PREFIX);
    await fs.mkdir(folder);
    await fs.writeFile(
      path.join(folder, "First.md"),
      "# First\n\nThe ink is dry.",
    );
    const snippets = path.join(folder, ".yhwh", "snippets");
    await fs.mkdir(snippets, { recursive: true });
    const local = path.join(snippets, "Desk.css");
    await fs.writeFile(
      local,
      ".canvas { letter-spacing: 1.125px !important; }",
    );
    const page = await launch(["--folder", folder]);
    assert.equal(await page.evaluate(() => typeof require), "undefined");
    const first = await page.evaluate(() => window.cloud.request("boxes"));
    assert.equal(first.boxes[0].path, folder);
    {
      const editor = page.getByLabel("Edit note");
      await editor.waitFor();
      await editor.click();
      await page.keyboard.press("Control+End");
      await page.keyboard.insertText(" Local edit.");
    }
    await app.close();
    app = null;
    const reopened = await launch([]);
    const second = await reopened.evaluate(() => window.cloud.request("boxes"));
    assert.equal(second.active, first.active);
    {
      assert.match(
        await fs.readFile(path.join(folder, "First.md"), "utf8"),
        /Local edit/,
      );
      await reopened
        .getByText(/Local edit/)
        .first()
        .waitFor();
    }
    const snapshot = async (name) => {
      if (process.env.CLOUD_SCREENSHOT)
        await reopened.screenshot({
          path: `${process.env.CLOUD_SCREENSHOT + name}.png`,
        });
    };
    const spacing = (value) =>
      reopened.waitForFunction((target) => {
        const canvas = document.querySelector(".canvas");
        return canvas && getComputedStyle(canvas).letterSpacing === target;
      }, value);
    await spacing("1.125px");
    await snapshot("editor");
    await reopened.keyboard.press("Control+,");
    const settings = reopened.getByRole("dialog", { name: "Settings" });
    await settings.waitFor();
    await snapshot("settings");
    for (const label of ["Appearance", "Global settings", "Boxes", "Sync"]) {
      await settings.getByRole("button", { name: label, exact: true }).click();
      await snapshot(label.toLowerCase().replace(/ /g, "-"));
      if (label === "Appearance") {
        await settings.getByText("Desk", { exact: true }).waitFor();
        await fs.writeFile(
          local,
          ".canvas { letter-spacing: 0.25px !important; }",
        );
        await settings
          .getByRole("button", { name: "Reload", exact: true })
          .click();
        await spacing("0.25px");
      }
    }
    await settings.getByLabel("WebDAV box URL").waitFor();
    if (process.env.CLOUD_SERVER)
      await require("./server.cjs").testServer({
        binary: path.resolve(process.env.CLOUD_SERVER),
        settings,
        page: reopened,
        folder,
        home,
      });
    await reopened.keyboard.press("Escape");
    await settings.waitFor({ state: "hidden" });
    // El can hand off another cloud while the first window is still open.
    // Chromium must not reorder these two flags and their arguments.
    const other = path.join(home, "Another box");
    const url = "https://notes.example.test/dav/other/";
    await fs.mkdir(other);
    await exec(
      executablePath,
      [desktop, "--disable-gpu", "--folder", other, "--connect", url],
      { env, timeout: 30000 },
    );
    await settings.getByLabel("WebDAV box URL").waitFor();
    assert.equal(await settings.getByLabel("WebDAV box URL").inputValue(), url);
    const third = await reopened.evaluate(() => window.cloud.request("boxes"));
    assert.equal(third.boxes.find((b) => b.id === third.active).path, other);
    assert.deepEqual(errors, []);
    console.log(
      "Desktop flushed local edits on close, reloaded CSS and accepted a second cloud from the CLI.",
    );
  } finally {
    await app?.close();
    await fs.rm(home, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
