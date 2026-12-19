import { withBoxLock } from "./lock.mjs";
import { openDB } from "idb";
import { sync } from "./sync.mjs";
let serial = 0;
const pending = new Map();
window.cloudReply = ({ id, result, error }) => {
  const promise = pending.get(id);
  if (!promise) return;
  pending.delete(id);
  if (error) promise.reject(Error(error));
  else promise.resolve(result);
};
export function request(method, args = {}) {
  if (window.cloud) return window.cloud.request(method, args);
  return new Promise((resolve, reject) => {
    const id = ++serial;
    pending.set(id, { resolve, reject });
    window.AndroidCloud.request(JSON.stringify({ id, method, args }));
  });
}
export const forBox =
  (box) =>
  (method, args = {}) =>
    method === "connect"
      ? withBoxLock(
          box,
          () => request(method, { ...args, box }),
          () => {
            throw Error("Sync in progress. Try again shortly.");
          },
        )
      : request(method, { ...args, box });

const jobs = new Map();
export function status(id) {
  if (!jobs.has(id)) jobs.set(id, { label: "Local only", icon: "hard-drive" });
  return jobs.get(id);
}
let db;
export async function run(id, hooks, confirmDeletes = false) {
  const job = status(id);
  if (job.running) {
    job.again = true;
    return;
  }
  job.running = true;
  const tell = (icon, label) => {
    Object.assign(job, { icon, label });
    hooks.update(id);
  };
  try {
    await withBoxLock(
      id,
      () => reconcile(id, hooks, confirmDeletes, job, tell),
      () => tell("refresh-cw", "Sync running in background"),
    );
  } catch (e) {
    tell("cloud-off", e.message || "Offline · retrying");
  } finally {
    job.running = false;
    hooks.update(id);
    if (job.again) {
      job.again = false;
      setTimeout(() => run(id, hooks), 500);
    }
  }
}
async function reconcile(id, hooks, confirmDeletes, job, tell) {
  const call = forBox(id);
  let state, key;
  try {
    const connection = await call("connection");
    if (!connection) {
      tell("hard-drive", "Local only");
      return;
    }
    tell("refresh-cw", "Checking for changes…");
    key = [id, connection.url, connection.user];
    db ??= await openDB("yhwh-cloud-sync", 1, {
      upgrade(db) {
        db.createObjectStore("pairs");
      },
    });
    state = (await db.get("pairs", key)) || {};
    let progressAt = 0;
    let conflicts = 0;
    await sync(call, state, {
      url: connection.url,
      confirmDeletes,
      compare: true,
      progress(n, path) {
        if (Date.now() - progressAt > 180) {
          tell("refresh-cw", n + " · " + path);
          progressAt = Date.now();
        }
      },
      busy: (path) => hooks.busy(id, path),
      conflict: (path) => {
        conflicts++;
        hooks.conflict(id, path);
      },
      changed: (path, file) => hooks.changed(id, path, file),
    });
    job.last = new Date().toLocaleTimeString();
    if (conflicts) tell("circle-alert", "Review conflict copies");
    else tell("check", "Synced at " + job.last);
  } catch (e) {
    tell("cloud-off", e.message || "Offline · retrying");
  } finally {
    try {
      if (state) await db.put("pairs", state, key);
    } catch {
      tell("circle-alert", "Could not save sync history");
    }
  }
}
export function settings(text) {
  const prefs = {};
  for (const line of text.split("\n")) {
    const match = line.match(/^\s*([^=\s#]+)\s*(?:=|\s)\s*(.*?)\s*$/);
    if (match) prefs[match[1]] = match[2];
  }
  return prefs;
}
export function setLine(text, key, value) {
  const lines = text
    .split("\n")
    .filter((line) => line.trim().split(/[=\s]/)[0] !== key);
  while (lines.at(-1) === "") lines.pop();
  return [...lines, key + " " + value, ""].join("\n");
}
