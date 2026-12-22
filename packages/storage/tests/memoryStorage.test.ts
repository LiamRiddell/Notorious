import { assertEquals, assertRejects } from "@std/assert";
import { MemoryStorage } from "../memory.ts";
import { StorageFailedError, VaultFenceError } from "../module.ts";
import { storageConformance } from "./conformance.ts";

storageConformance("MemoryStorage", ({ maxFileBytes }) => {
  const storage = new MemoryStorage({ maxFileBytes });
  return Promise.resolve({
    storage,
    fillUp: () => storage.fillUp(),
    takeAway: () => Promise.resolve(storage.takeAway()),
    close: () => Promise.resolve(),
  });
});

Deno.test("MemoryStorage refuses a create past its capacity and frees the space a removal gives back", async () => {
  const storage = new MemoryStorage({ capacity: 10 });
  await storage.create("a.bin", new Uint8Array(6));
  await assertRejects(() => storage.create("b.bin", new Uint8Array(5)), StorageFailedError);
  await storage.remove("a.bin");
  await storage.create("b.bin", new Uint8Array(10));
  assertEquals(await storage.list(""), [{ name: "b.bin", isFolder: false }]);
});

Deno.test("MemoryStorage answers its reach and refuses everything once taken away as denied", async () => {
  const storage = new MemoryStorage();
  assertEquals(await storage.reach(), "ok");
  await storage.assertInPlace();
  storage.takeAway("denied");
  assertEquals(await storage.reach(), "denied");
  const refused = await assertRejects(() => storage.assertInPlace(), VaultFenceError);
  assertEquals(refused.problem, "vault_moved");
});
