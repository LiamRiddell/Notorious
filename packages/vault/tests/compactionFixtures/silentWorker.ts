/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * A compaction worker that takes its request and never answers, as one stuck in a loop would:
 * its supervisor must stop it (compactionSupervisor.test.ts).
 */
self.onmessage = () => {};
