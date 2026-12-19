// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, test, vi } from "vitest";
import type { Client } from "../../client.ts";
import { CloudSection } from "./cloud_section.tsx";

afterEach(() => {
  render(null, document.body);
  vi.unstubAllGlobals();
});

function client() {
  return {
    bootConfig: { accountManaged: true, spaceName: "Horeb" },
    isReadOnlyMode: () => false,
    ui: {
      viewState: {
        current: { path: "Cloud.md" },
        commands: new Map([
          ["Share: Page", {}],
          ["Sync: Space", {}],
        ]),
      },
    },
    runCommandByName: vi.fn(async () => {}),
  } as unknown as Client;
}

test("Publish is private until a share action is chosen", async () => {
  const app = client();
  const onClose = vi.fn();
  vi.stubGlobal(
    "location",
    new URL("https://example.org/horeb/Cloud?private=1#editor"),
  );
  await act(() =>
    render(
      h(CloudSection, { client: app, page: "Publish", onClose }),
      document.body,
    ),
  );
  expect(document.querySelector("input")?.value).toBe(
    "https://example.org/horeb/Cloud",
  );
  expect(app.runCommandByName).not.toHaveBeenCalled();
  document.querySelector<HTMLButtonElement>(".yh-actions button")!.click();
  expect(onClose).toHaveBeenCalledOnce();
  expect(app.runCommandByName).toHaveBeenCalledWith("Share: Page");
});

test("Sync shows an advertised server and a single box prefix", async () => {
  const base = document.createElement("base");
  base.href = "https://example.org/horeb/";
  document.head.append(base);
  try {
    const probe = vi.fn(
      async () => new Response("", { headers: { DAV: "1, 2" } }),
    );
    vi.stubGlobal("fetch", probe);
    vi.stubGlobal("location", new URL("https://example.org/horeb/Cloud"));
    const app = client();
    await act(() =>
      render(h(CloudSection, { client: app, page: "Sync" }), document.body),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(document.querySelector("input")?.value).toBe(
      "https://example.org/dav/horeb/",
    );
    expect(probe).toHaveBeenCalledWith(
      "/dav/",
      expect.objectContaining({ method: "OPTIONS", credentials: "omit" }),
    );
  } finally {
    base.remove();
  }
});

test("View server copy checks the original revision and renders raw Markdown as text", async () => {
  const base = document.createElement("base");
  base.href = "https://example.org/box/";
  document.head.append(base);
  try {
    const read = vi.fn(
      async () =>
        new Response("# Note\n<img src=evil>", {
          headers: { "x-silverbullet-revision": "rev" },
        }),
    );
    vi.stubGlobal("fetch", read);
    const app = client();
    app.bootConfig.accountManaged = false;
    await act(() =>
      render(h(CloudSection, { client: app, page: "Sync" }), document.body),
    );
    await act(async () => {
      document
        .querySelector<HTMLButtonElement>(".yh-server-copy button")!
        .click();
    });
    await vi.waitFor(() =>
      expect(document.querySelector("pre")?.textContent).toBe(
        "# Note\n<img src=evil>",
      ),
    );
    expect(document.querySelector("img")).toBeNull();
    expect(read).toHaveBeenCalledWith(
      new URL("https://example.org/box/.fs/Cloud.md"),
      expect.objectContaining({
        cache: "no-store",
        headers: expect.objectContaining({ "X-YHWH-Server": "1" }),
      }),
    );
  } finally {
    base.remove();
  }
});
