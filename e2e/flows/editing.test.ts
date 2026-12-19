import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import {
  closePicker,
  openPicker,
  openPagePicker,
  createPageViaPagePicker,
  docText,
} from "../fixtures/actions.ts";
import {
  expect,
  gotoSilverBulletPage,
  mod,
  shiftChord,
  test,
  waitForPersistedContent,
} from "../fixtures/core.ts";

async function selectText(page: Page, text: string): Promise<void> {
  await page.evaluate((needle) => {
    const view = (globalThis as any).client.editorView;
    const start = view.state.doc.toString().indexOf(needle);
    if (start < 0) throw new Error(`Could not find ${needle}`);
    view.dispatch({
      selection: { anchor: start, head: start + needle.length },
    });
    view.focus();
  }, text);
}

test("a fresh space can be edited, saved and reopened", async ({
  sbPage,
  sbServer,
}) => {
  const editor = sbPage.locator("#sb-editor .cm-content");
  await expect(editor).toBeVisible();
  await expect(editor).toContainText("Welcome to your personal space");

  await createPageViaPagePicker(sbPage, "First Note");
  await sbPage.locator("#sb-editor .cm-content").click();
  await sbPage.keyboard.insertText("A durable first note.");
  await waitForPersistedContent(
    sbServer,
    "First Note.md",
    "A durable first note.",
  );

  await gotoSilverBulletPage(sbPage, sbServer, "First Note");
  await expect(editor).toContainText("A durable first note.");
});

test.describe("formatting and search", () => {
  test.use({
    spaceFiles: {
      "Formatting.md": "bold phrase\nitalic phrase\nFirst item\nSecond item\n",
      "Search.md": "red apple\nred apple pie\nblueberry\n",
    },
  });

  test("common formatting shortcuts persist markdown", async ({
    page,
    sbServer,
  }) => {
    await gotoSilverBulletPage(page, sbServer, "Formatting");

    await selectText(page, "bold phrase");
    await page.keyboard.press(`${mod}+b`);
    await expect.poll(() => docText(page)).toContain("**bold phrase**");
    await selectText(page, "italic phrase");
    await page.keyboard.press(`${mod}+i`);
    await expect.poll(() => docText(page)).toContain("_italic phrase_");
    await selectText(page, "First item\nSecond item");
    await page.keyboard.press(shiftChord("8"));

    await waitForPersistedContent(
      sbServer,
      "Formatting.md",
      "**bold phrase**\n_italic phrase_\n* First item\n* Second item\n",
    );
  });

  test("the editor search panel replaces all matches and saves", async ({
    page,
    sbServer,
  }) => {
    await gotoSilverBulletPage(page, sbServer, "Search");
    await page.locator("#sb-editor .cm-content").click();
    await page.keyboard.press(`${mod}+f`);

    const panel = page.locator(".cm-panel.cm-search");
    await panel.locator('input[name="search"]').fill("red apple");
    await panel.locator('input[name="replace"]').fill("green pear");
    await panel.locator('button[name="replaceAll"]').click();

    await expect
      .poll(() => docText(page))
      .toBe("green pear\ngreen pear pie\nblueberry\n");
    await waitForPersistedContent(
      sbServer,
      "Search.md",
      "green pear\ngreen pear pie\nblueberry\n",
    );
  });
});

test.describe("rich-text paste", () => {
  test.use({ spaceFiles: { "Paste.md": "" } });

  test("rich HTML becomes linked and formatted markdown on first paste", async ({
    page,
    sbServer,
  }) => {
    await gotoSilverBulletPage(page, sbServer, "Paste");
    const editor = page.locator("#sb-editor .cm-content");
    await editor.click();

    await page.evaluate(() => {
      const clipboardData = new DataTransfer();
      clipboardData.setData(
        "text/html",
        '<strong>Hello</strong> <em>world</em> <a href="https://example.com">Reference</a>',
      );
      clipboardData.setData("text/plain", "Hello world Reference");
      const event = new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
      });
      Object.defineProperty(event, "clipboardData", { value: clipboardData });
      document.querySelector("#sb-editor .cm-content")!.dispatchEvent(event);
    });

    await waitForPersistedContent(
      sbServer,
      "Paste.md",
      /\*\*Hello\*\* \*world\* \[Reference\]\(https:\/\/example\.com\)/,
    );
    await gotoSilverBulletPage(page, sbServer, "Paste");
    await expect
      .poll(() => docText(page))
      .toMatch(
        /\*\*Hello\*\* \*world\* \[Reference\]\(https:\/\/example\.com\)/,
      );
  });
});

test.describe("extension-assisted editing", () => {
  test.use({
    spaceFiles: {
      "Completion.md": [
        "# Completion",
        "",
        "```space-lua",
        "editor.getT",
        "```",
        "",
      ].join("\n"),
      "Review.md": [
        "Before.",
        "",
        "<!--",
        "",
        "* [ ] Follow up",
        "",
        "-->",
        "",
        "After.",
        "",
      ].join("\n"),
    },
  });

  test("Lua completion inserts a documented API call", async ({
    page,
    sbServer,
  }) => {
    await gotoSilverBulletPage(page, sbServer, "Completion");
    await page.evaluate(async () => {
      const client = (globalThis as any).client;
      const view = client.editorView;
      const text = view.state.doc.toString();
      const cursor = text.indexOf("editor.getT") + "editor.getT".length;
      view.dispatch({ selection: { anchor: cursor } });
      view.focus();
    });

    await expect(page.locator(".cm-content")).toBeFocused();
    await page.keyboard.press("Control+Space");

    const option = page.locator(".cm-tooltip-autocomplete li", {
      hasText: "getText()",
    });
    await expect(option).toBeVisible();
    await expect(option.locator(".cm-completionDetail")).toContainText(
      "full text",
    );
    await option.click();

    await waitForPersistedContent(
      sbServer,
      "Completion.md",
      /editor\.getText\(\)/,
    );
  });

  test("resolving a rendered comment removes the whole comment", async ({
    page,
    sbServer,
  }) => {
    await gotoSilverBulletPage(page, sbServer, "Review");
    await expect(
      page.locator(".sb-comment-block", { hasText: "Follow up" }),
    ).toBeVisible();
    await expect(
      page.locator('.sb-comment-block input[type="checkbox"]'),
    ).toHaveCount(1);

    await page.locator(".sb-comment-resolve").first().click();
    await waitForPersistedContent(
      sbServer,
      "Review.md",
      /^(?![\s\S]*Follow up)[\s\S]*Before\.[\s\S]*After\./,
    );
    const saved = await (
      await page.request.get(`${sbServer.url}/.fs/Review.md`)
    ).text();
    expect(saved).not.toMatch(/<!--|-->/);
  });
});

test.describe("YHWH Cloud note editing", () => {
  test.use({ spaceFiles: { "index.md": "Sun\nMoon" } });

  test("palette and switcher have distinct shortcuts, and a new note lands on disk", async ({
    sbPage: page,
    sbServer,
  }) => {
    const editor = page.locator("#sb-editor .cm-content");
    await editor.click();
    await openPicker(page, `${mod}+p`, "Command");
    await closePicker(page);
    await openPagePicker(page);
    await closePicker(page);
    await page.keyboard.press(`${mod}+Alt+n`);
    const prompt = page.locator(".sb-prompt-input");
    await prompt.fill("Daily/Sunrise");
    await prompt.press("Enter");
    await expect(page.locator(".yc-tabs [aria-current=page]")).toHaveText(
      "Sunrise",
    );
    await expect(editor).toBeFocused();
    await page.keyboard.insertText("Dawn");
    await waitForPersistedContent(sbServer, "Daily/Sunrise.md", "Dawn");
    expect(
      await readFile(join(sbServer.spaceDir, "Daily", "Sunrise.md"), "utf8"),
    ).toBe("Dawn");
  });

  test("format tools preserve selection and Tab advances from link to destination", async ({
    sbPage: page,
    sbServer,
  }) => {
    await selectText(page, "Sun");
    const bar = page.getByRole("toolbar", { name: "Format note" });
    const bold = bar.getByRole("button", { name: "Bold", exact: true });
    await bold.click();
    await expect.poll(() => docText(page)).toBe("**Sun**\nMoon");
    await bold.click();
    await expect.poll(() => docText(page)).toBe("Sun\nMoon");
    await page.keyboard.press(`${mod}+k`);
    await expect.poll(() => docText(page)).toBe("[Sun]()\nMoon");
    await page.keyboard.insertText("https://example.org");
    await page.keyboard.press("Tab");
    await page.keyboard.type("!");
    await waitForPersistedContent(
      sbServer,
      "index.md",
      "[Sun](https://example.org)!\nMoon",
    );
  });

  test("typed Markdown markers surround selections, lists toggle, fences close", async ({
    sbPage: page,
    sbServer,
  }) => {
    await selectText(page, "Sun");
    await page.keyboard.type("**");
    await expect.poll(() => docText(page)).toBe("**Sun**\nMoon");
    await selectText(page, "**Sun**\nMoon");
    await page.keyboard.press(shiftChord("7"));
    await expect.poll(() => docText(page)).toBe("1. **Sun**\n2. Moon");
    await page.keyboard.press(shiftChord("7"));
    await expect.poll(() => docText(page)).toBe("**Sun**\nMoon");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await page.keyboard.insertText("```");
    await page.keyboard.press("Enter");
    await page.keyboard.type("echo hello");
    await waitForPersistedContent(
      sbServer,
      "index.md",
      "**Sun**\nMoon\n```\necho hello\n```",
    );
  });
});
