// The editor and Android's scheduled worker share one origin and IndexedDB.
// File editing never takes this lock. Only sync and changing accounts do.
export function withBoxLock(id, action, busy, locks = navigator.locks) {
  if (!locks) return action();
  return locks.request(
    "yhwh-cloud:" + id,
    { ifAvailable: true },
    (lock) => lock ? action() : busy(),
  );
}
