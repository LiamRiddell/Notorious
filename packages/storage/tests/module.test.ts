import { assert, assertEquals } from "@std/assert";
import { MAX_FILE_BYTES, PACKAGE_NAME, STORAGE_ERRORS } from "../module.ts";
import { MemoryStorage } from "../memory.ts";

Deno.test("storage: names itself, its file limit and the errors every adapter throws", () => {
  assertEquals(PACKAGE_NAME, "@notorious/storage");
  assertEquals(MAX_FILE_BYTES, 1024 * 1024 * 1024);
  assertEquals(STORAGE_ERRORS.length, 5);
  assert(new MemoryStorage() instanceof MemoryStorage);
});
