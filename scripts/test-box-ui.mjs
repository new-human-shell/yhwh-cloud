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
      ];
      const text = {
        "index.md":
          "# The burning bush\n\nFollow [[Exodus]] up the mountain.\n\n## Things to bring\n\n- [x] Staff\n- [ ] Sandals",
        "Exodus.md":
          "---\nauthor: Anonymous\n---\n# Exodus\n\nFrom [[index#This|here]]",
        "drafts/Hidden.md": "Not ready",
        "Private.md": "---\nprivate: true\n---\nOnly me.",
      };
      window.written = [];
      window.cloud = {
        request: async (method, args) => {
          switch (method) {
            case "boxes":
              return { boxes, active: "a", global: "" };
            case "list":
              return args.box === "b"
                ? []
                : Object.entries(text).map(([path, t]) => ({
                    path,
                    size: t.length,
                    mtime: 1,
                  }));
            case "settings":
              return "";
            case "connection":
              return args.box === "a"
                ? null
                : { url: "https://example.org/dav/docs/", user: "test" };
            case "snippets":
              return [
                {
                  name: "My style",
                  css: ".cm-header-1{color:rgb(226,104,105)!important;position:fixed}",
                },
              ];
            case "read":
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
    await snap("editor");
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
    assert.deepEqual(errors, []);
    console.log(
      "Snippets, settings and reviewed publish passed at " + width + "px",
    );
    await page.close();
  }
} finally {
  await browser.close();
}
