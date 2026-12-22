/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * A compaction worker that answers what does not read: text for its state, a route of its own and
 * a prototype name, as a worker running code it was not built with might. Its supervisor refuses
 * the answer by name (compactionSupervisor.test.ts).
 */
self.onmessage = () => {
  self.postMessage(JSON.parse(
    '{"type":"compaction.rebuilt","state":"not bytes","route":"mine","unreadable":[],"__proto__":{"ok":true}}',
  ));
};
