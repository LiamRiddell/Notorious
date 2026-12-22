import { assert, assertEquals } from "@std/assert";
import { fullPass, PACKAGE_NAME, SYNC_WORKER_URL, SyncKey, VaultSync } from "../module.ts";

Deno.test("sync: names itself and offers the worker, the pass, the loop and the sealing", () => {
  assertEquals(PACKAGE_NAME, "@notorious/sync");
  assert(SYNC_WORKER_URL.pathname.endsWith("/packages/sync/src/worker.ts"));
  assertEquals(typeof fullPass, "function");
  assertEquals(typeof SyncKey.from, "function");
  assertEquals(typeof VaultSync, "function");
});
