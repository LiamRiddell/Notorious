/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
// A worker that never answers, to prove the core times out instead of hanging.
self.onmessage = () => {};
