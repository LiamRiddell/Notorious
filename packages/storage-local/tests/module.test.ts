import { assertEquals } from "@std/assert";
import { PACKAGE_NAME, TEMPORARY_SUFFIX } from "../module.ts";

Deno.test("storage-local: names itself and the ending of a file still being written", () => {
  assertEquals(PACKAGE_NAME, "@notorious/storage-local");
  assertEquals(TEMPORARY_SUFFIX, ".part");
});
