// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, test, vi } from "vitest";
import { copyToClipboard } from "../../clipboard.ts";
import { FilesConnection } from "./FilesConnection.tsx";

vi.mock("../../clipboard.ts", () => ({ copyToClipboard: vi.fn() }));

afterEach(() => {
  render(null, document.body);
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function mount(fetch: ReturnType<typeof vi.fn>) {
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("location", { origin: "https://notes.example.org:444" });
  await act(async () => {
    render(h(FilesConnection, { username: "alice" }), document.body);
  });
  await act(async () => {
    await Promise.resolve();
  });
}

test("only the advertised DAV root is copied, without credentials or the account in the URL", async () => {
  const probe = vi
    .fn()
    .mockResolvedValue(new Response("", { headers: { dav: "1, 2" } }));
  await mount(probe);
  expect(probe).toHaveBeenCalledWith(
    "/dav/",
    expect.objectContaining({
      method: "OPTIONS",
      credentials: "omit",
      redirect: "error",
    }),
  );
  expect(document.querySelector("details")?.open).toBe(false);
  expect(document.querySelector("code")?.textContent).toBe("alice");
  expect(document.querySelector("input")).toBeNull();
  const urls = [
    "https://notes.example.org:444/dav/",
    "davs://notes.example.org:444/dav/",
  ];
  expect(
    [...document.querySelectorAll("pre")].map((e) => e.textContent),
  ).toEqual(urls);
  for (const button of document.querySelectorAll("button")) {
    await act(async () => {
      button.click();
    });
  }
  expect(vi.mocked(copyToClipboard).mock.calls.map(([url]) => url)).toEqual(
    urls,
  );
});

test("stays hidden without WebDAV", async () => {
  await mount(vi.fn().mockResolvedValue(new Response("OK")));
  expect(document.querySelector("details")).toBeNull();
});

test("stays hidden if the endpoint is unreachable", async () => {
  await mount(vi.fn().mockRejectedValue(new Error("Unavailable")));
  expect(document.querySelector("details")).toBeNull();
});
