import test from "node:test";
import assert from "node:assert/strict";
import { locks } from "node:worker_threads";
import { withBoxLock } from "./lock.mjs";

test("a scheduled pass excludes peers only in its own box", async () => {
  const enter = (id) => withBoxLock(id, () => "acquired", () => "busy", locks);
  await withBoxLock("a", async () => {
    assert.equal(await enter("a"), "busy");
    assert.equal(await enter("b"), "acquired");
  }, assert.fail, locks);
  assert.equal(await enter("a"), "acquired");
});
test("failed passes release the account lock", async () => {
  await assert.rejects(
    withBoxLock("c", async () => { throw Error("offline"); }, assert.fail, locks),
    /offline/,
  );
  assert.equal(await withBoxLock("c", () => "reconnected", assert.fail, locks), "reconnected");
});
