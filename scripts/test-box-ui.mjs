// Exercise the exact native editor bundle in Chrome with disposable box data.
// The desktop and Android integration suites test the bridges separately.
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
try {
  for (const width of [1350, 390]) {
    const phone = width === 390;
    const page = await browser.newPage({
      viewport: { width, height: 820 },
      isMobile: phone,
      hasTouch: phone,
    });
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.setDefaultTimeout(10000);
    await page.addInitScript(() => {
      const boxes = [
        { id: "a", name: "Horeb", path: "/mnt/horeb" },
        { id: "b", name: "Documentation", path: "/docs" },
        { id: "c", name: "Letters", path: "/letters" },
      ];
      window.accounts = {
        b: { url: "https://example.org/dav/docs/", user: "test" },
        c: { url: "https://example.org/dav/mail/", user: "test" },
      };
      const text = {
        "index.md":
          "---\ntitle: Moses\n---\n\n# The burning bush\n\nFollow [[Exodus]] up the mountain.\n\n---\n\n## Things to bring\n\n- [x] Staff\n- [ ] Sandals\n\n***\n\n_ _ _\n\nHeading\n---\n\n```\n---\n```",
        "Exodus.md":
          "---\nauthor: Anonymous\n---\n# Exodus\n\nFrom [[index#This|here]]",
        "drafts/Hidden.md": "Not ready",
        "Private.md": "---\nprivate: true\n---\nOnly me.",
      };
      window.written = [];
      window.cloud = {
        request: async (method, args) => {
          switch (method) {
            case "agentStyle":
              return {};
            case "updates":
              window.updateRequests = (window.updateRequests || 0) + 1;
              return;
            case "boxes":
              return { boxes, active: "a", global: "" };
            case "list":
              return args.box !== "a"
                ? []
                : Object.entries(text).map(([path, t]) => ({
                    path,
                    size: t.length,
                    mtime: 1,
                  })).concat(window.AndroidCloud ? [
                    {path:"a.png", size:68, mtime:1}, {path:"b.png", size:68, mtime:1}
                  ] : []);
            case "settings":
              return "";
            case "connection":
              return window.accounts[args.box] ?? null;
            case "connect":
              if (args.url)
                window.accounts[args.box] = { user: args.user, url: args.url };
              else delete window.accounts[args.box];
              return;
            case "snippets":
              return [
                {
                  name: "My style",
                  css: ".cm-header-1{color:rgb(226,104,105)!important;position:fixed}",
                },
              ];
            case "read":
              if (args.path.endsWith(".png")) return "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/e1sAAAAASUVORK5CYII=";
              return btoa(text[args.path]);
            case "configure":
              window.config = args.text;
              return;
            case "write":
              window.written.push(args);
              return;
            case "dav":
              throw Error("Offline");
            default:
              throw Error("Unexpected " + method);
          }
        },
      };
    });
    await page.goto(pathToFileURL("dist/box/index.html").href);
    const snap = async (label) => {
      if (process.env.BOX_SCREENSHOT)
        await page.screenshot({
          path: process.env.BOX_SCREENSHOT + width + "-" + label + ".png",
        });
    };
    const heading = page.locator(".cm-header-1").first();
    await heading.waitFor();
    assert.deepEqual(
      await heading.evaluate((el) => {
        const s = getComputedStyle(el);
        return [s.color, s.position];
      }),
      ["rgb(226, 104, 105)", "static"],
    );
    const editor = page.getByLabel("Edit note");
    const rules = editor.locator(".cm-hr");
    assert.equal(await editor.getAttribute("spellcheck"), "false");
    assert.equal(await rules.count(), 3);
    assert.equal(
      await rules.first().evaluate((el) =>
        getComputedStyle(el, "::after").borderTopWidth),
      "1px",
    );
    assert.equal(
      await editor.evaluate(async (el) => {
        await document.fonts.ready;
        return getComputedStyle(el).fontFamily.includes("Inter") &&
          [...document.fonts].some((font) =>
            font.family === "Inter" && font.status === "loaded");
      }),
      true,
    );
    await snap("editor");
    await rules.first().click();
    await editor.locator(".cm-hr-source").waitFor();
    assert.equal(await rules.first().textContent(), "---");
    await page.keyboard.press("ArrowDown");
    assert.equal(await rules.first().textContent(), "");
    await page.getByLabel("Complete task").click();
    await page.waitForFunction(() => window.written.length === 1);
    assert.match(
      await page.evaluate(() => atob(window.written.pop().data)),
      /\[x\] Sandals/,
    );
    if (!phone) {
      await page.getByLabel("Outline", { exact: true }).click();
      await page.getByLabel("Backlinks", { exact: true }).click();
      await page
        .locator(".backlinks .match")
        .filter({ hasText: "Exodus.md" })
        .waitFor();
      await snap("backlinks");
    }
    await page.keyboard.press("Control+,");
    const modal = page.getByRole("dialog");
    const button = (name) =>
      modal.getByRole("button", { name, exact: true }).first().click();
    const section = async (name) => {
      if (phone) await button("All settings");
      await button(name);
    };
    await section("Appearance");
    await snap("appearance");
    await modal.getByRole("switch", { name: "My style" }).click();
    assert.equal(
      await page.evaluate(() => window.config),
      "snippet.My%20style off\n",
    );
    await section("Editor");
    const spelling = modal.getByRole("switch", { name: "Spellcheck" });
    assert.equal(await spelling.getAttribute("aria-checked"), "false");
    await spelling.click();
    assert.equal(await editor.getAttribute("spellcheck"), "true");
    assert.match(await page.evaluate(() => window.config), /spelling on/);
    await spelling.click();
    assert.equal(await editor.getAttribute("spellcheck"), "false");
    await modal.getByRole("switch", { name: "Live preview" }).click();
    assert.equal(await editor.locator(".cm-hr-source").count(), 3);
    assert.equal(await rules.first().textContent(), "---");
    await section("Publish");
    await modal.getByText("Publish selected notes", { exact: true }).click();
    assert.equal(
      await modal
        .locator(".publish-list label")
        .allTextContents()
        .then((r) => r.some((t) => t.includes("Hidden"))),
      false,
    );
    await modal.getByLabel("Exodus.md", { exact: true }).check();
    await button("Review 1 selected");
    await modal.getByText("Add · Exodus.md", { exact: true }).click();
    await snap("publish");
    assert.equal(await page.evaluate(() => window.written.length), 0);
    await button("Publish 1 note publicly");
    await modal.getByText(/Saved to Documentation/).waitFor();
    const written = await page.evaluate(() =>
      window.written.map((f) => [f.box, f.path, f.expected, atob(f.data)]),
    );
    assert.deepEqual(written, [
      ["b", "Exodus.md", null, "# Exodus\n\nFrom [[index#This|here]]"],
    ]);
    await section("Sync");
    await snap("connections");
    await button("Remove cloud from Documentation");
    await button("Cancel");
    assert.deepEqual(await page.evaluate(() => Object.keys(window.accounts)), ["b", "c"]);
    await button("Remove cloud from Documentation");
    await button("Disconnect");
    await modal.getByRole("button", { name: "Remove cloud from Documentation" })
      .waitFor({ state: "hidden" });
    assert.deepEqual(await page.evaluate(() => Object.keys(window.accounts)), ["c"]);
    assert.equal(await page.evaluate(() => window.written.length), 1);
    await modal.getByLabel("WebDAV box URL").fill("https://example.org/dav/notes/");
    await modal.getByLabel("Username").fill("owner");
    await modal.getByLabel("Password").fill("offline-test");
    await button("Connect and sync");
    await button("Remove cloud from Horeb");
    await button("Disconnect");
    await modal.getByText("Genesis · Local only").waitFor();
    assert.deepEqual(await page.evaluate(() => Object.keys(window.accounts)), ["c"]);
    assert.equal(await page.evaluate(() => window.written.length), 1);
    await page.keyboard.press("Escape");
    await editor.click();
    await page.keyboard.press("Control+a");
    await page.keyboard.insertText("---");
    await rules.first().waitFor();
    assert.equal(await rules.count(), 1);
    assert.deepEqual(errors, []);
    console.log(
      "Editor, cloud removal and reviewed publish passed at " + width + "px",
    );
    if (phone) {
      await page.addInitScript(() => { window.AndroidCloud = {}; });
      await page.reload();
      const tap = name => page.getByRole("button", {name, exact: true}).filter({visible: true}).first().click();
      const line = page.getByRole("heading", {name:/I left a light on in the wilderness/});
      await line.waitFor();
      await page.waitForFunction(() => getComputedStyle(document.querySelector(".cloud-home")).backgroundImage.includes("exodus-sinai.jpg"));
      await page.evaluate(() => new Promise((resolve,reject) => {
        const art = new Image();
        art.onload = () => art.naturalWidth === 1672 ? resolve() : reject(Error("Unexpected Exodus image"));
        art.onerror = reject;
        art.src = "exodus-sinai.jpg";
      }));
      await snap("mobile-home");
      await tap("Edit welcome line");
      await page.getByLabel("Welcome line", {exact:true}).fill("A pillar of fire");
      await tap("Save welcome line");
      await page.reload();
      await page.getByRole("heading", {name:/A pillar of fire/}).waitFor();
      await tap("Edit welcome line");
      await page.getByLabel("Welcome line", {exact:true}).fill("Discard this");
      await tap("Cancel editing");
      await page.getByRole("heading", {name:/A pillar of fire/}).waitFor();
      await tap("Browse files");
      await tap("Home");
      await page.getByRole("heading", {name:/A pillar of fire/}).waitFor();
      await tap("Browse files");
      await tap("drafts");
      await tap("Set working bookmark");
      await tap("Parent directory");
      await tap("Go to working bookmark");
      await snap("mobile-folder");
      await tap("Hidden.md");
      assert.match(await editor.textContent(), /Not ready/);
      await page.evaluate(() => window.boxBack());
      await tap("Home directory");
      await tap("a.png");
      const photo = page.locator(".phone-photo img");
      await photo.waitFor();
      const {x, y, width, height} = await photo.boundingBox();
      const cx = Math.floor(x + width/2), cy = Math.floor(y + height/2);
      const touch = await page.context().newCDPSession(page);
      const dispatch = (type, ...points) => touch.send("Input.dispatchTouchEvent", {
        type, touchPoints: points.map(([x,y], id) => ({x,y,id}))
      });
      await dispatch("touchStart", [cx-25,cy], [cx+25,cy]);
      await dispatch("touchMove", [cx-70,cy], [cx+70,cy]);
      await dispatch("touchEnd");
      assert.ok(await photo.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).a > 2));
      await page.touchscreen.tap(cx,cy);
      await page.touchscreen.tap(cx,cy);
      assert.equal(await photo.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).a), 1);
      await dispatch("touchStart", [cx+65,cy]);
      await dispatch("touchMove", [cx-65,cy]);
      await dispatch("touchEnd");
      await page.getByRole("img", {name:"b.png", exact:true}).waitFor();
      await touch.detach();
      await tap("History");
      await tap("Hidden.md");
      await tap("Settings");
      await snap("mobile-settings");
      await tap("Update All");
      assert.equal(await page.evaluate(() => window.updateRequests), 1);
      await tap("Sync");
      await modal.getByLabel("WebDAV box URL").waitFor();
      assert.deepEqual(errors, []);
      console.log("Android folder navigation, bookmark, history, pinch, double tap, photo swipe, editor, sync and update entry passed");
    }
    await page.close();
  }
} finally {
  await browser.close();
}
