import { request, run } from "./native.mjs";

// On older WebViews without Web Locks, only let the editor reconcile.
const hooks = { update() {}, changed() {}, busy: () => false, conflict() {} };
async function background() {
  try {
    if (navigator.locks) {
      const { boxes } = await request("boxes");
      for (const { id } of boxes) await run(id, hooks);
    }
  } finally {
    window.AndroidCloud.done();
  }
}
background();
