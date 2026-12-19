// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, test, vi } from "vitest";
import type { Client } from "../client.ts";
import { EventHook } from "../plugos/hooks/event.ts";
import { System } from "../plugos/system.ts";
import { OfflineStatus } from "./cloud.tsx";

afterEach(() => render(null, document.body));

test("the bottom check waits for a full scan and an idle worker, and retries through Sync", async () => {
  const eventHook = new EventHook();
  eventHook.apply(new System());
  const runCommandByName = vi.fn(async () => {});
  const state = {
    isOnline: true,
    unsavedChanges: false,
    commands: new Map([["Sync: Space", {}]]),
  };
  const client = {
    bootConfig: {},
    fullSyncCompleted: false,
    eventHook,
    runCommandByName,
    ui: { viewState: state },
  } as unknown as Client;
  const mount = () =>
    act(() => render(h(OfflineStatus, { client }), document.body));
  const emit = (event: string, payload: unknown) =>
    act(async () => {
      await eventHook.dispatchEvent("service-worker:" + event, payload);
    });
  const button = () => document.querySelector("button")!;
  const icon = () => button().dataset.icon;
  await mount();
  expect(icon()).toBe("refresh-cw");
  await emit("sync-busy", { busy: true });
  await emit("space-sync-complete", { operations: 1 });
  expect(icon()).toBe("refresh-cw");
  await emit("sync-busy", { busy: false });
  expect(icon()).toBe("check");
  state.unsavedChanges = true;
  await mount();
  expect(icon()).toBe("refresh-cw");
  state.unsavedChanges = false;
  state.isOnline = false;
  await mount();
  expect(icon()).toBe("cloud-off");
  state.isOnline = true;
  await emit("sync-error", { message: "Unavailable" });
  expect(icon()).toBe("triangle-alert");
  button().click();
  expect(runCommandByName).toHaveBeenCalledWith("Sync: Space");
  await emit("space-sync-complete", { operations: 0 });
  expect(icon()).toBe("check");
  await emit("sync-busy", { busy: true });
  await emit("sync-conflict", { path: "Note.md" });
  await emit("space-sync-complete", { operations: 2 });
  await emit("sync-busy", { busy: false });
  expect(icon()).toBe("triangle-alert");
  expect(button().title).toContain("conflicting copies");
  await emit("space-sync-complete", { operations: 0 });
  expect(icon()).toBe("check");
  await act(() => render(null, document.body));
  expect(eventHook.listenerCount().listeners).toBe(0);
});
