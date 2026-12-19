import { expect, gotoSilverBulletPage, test } from "../fixtures/core.ts";

test.use({
  spaceFiles: {
    "index.md":
      "# Across the water\n\nA **local** copy.\n\n## A note\n\nTry [[Horeb]].\n",
    "Horeb.md": "# Horeb\n",
    ".yhwh/settings": "font-size\t21\nline-width\t690\nmode\tsamuel\n",
    ".obsidian/snippets/editor.css":
      ".sb-line-h2 {color:#feeeaa !important;} body { background-color: red !important; }",
  },
});

for (const width of [390, 1280]) {
  test(
    "Box settings and imported notes at " + width,
    async ({ page, sbServer }) => {
      await page.setViewportSize({ width, height: 850 });
      await gotoSilverBulletPage(page, sbServer, "index");
      await expect(page.locator(".yc-sync")).toBeVisible();
      await expect(page.locator(".yc-document .cm-editor")).toHaveCSS(
        "font-size",
        "21px",
      );
      await expect(page.locator(".sb-line-h2").first()).toHaveCSS(
        "color",
        "rgb(254, 238, 170)",
      );
      await expect(page.locator(".sb-line-h1").first()).toHaveCSS(
        "color",
        "rgb(224, 102, 102)",
      );
      await expect(page.locator("body")).not.toHaveCSS(
        "background-color",
        "rgb(255, 0, 0)",
      );

      await page.locator('.yc-ribbon [aria-label="Settings"]').click();
      const dialog = page.locator("dialog.yh-settings");
      await expect(dialog.locator(".yh-settings-nav")).toBeVisible();
      for (const section of ["Box", "Sync", "Publish", "Appearance"]) {
        await dialog
          .getByRole("button", { name: section, exact: true })
          .click();
        if (section === "Box")
          await expect(dialog).toContainText("Dave. I’m in the box.");
        if (section === "Publish")
          await expect(dialog).toContainText("Share a copy");
        if (section === "Sync") {
          await dialog
            .getByRole("button", { name: "View server copy" })
            .click();
          await expect(dialog.locator("pre")).toContainText("Across the water");
        }
        if (section === "Appearance")
          await expect(
            dialog.getByRole("spinbutton", { name: "Editor font size" }),
          ).toBeVisible();
        if (width === 390)
          await dialog
            .getByRole("button", { name: "Back to settings" })
            .click();
      }
      await dialog.getByRole("button", { name: "Close settings" }).click();
      await expect(dialog).not.toBeVisible();
    },
  );
}
