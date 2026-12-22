import { assertEquals } from "@std/assert";
import { PACKAGE_NAME } from "../module.ts";

Deno.test("collaboration-server: names itself", () => {
  assertEquals(PACKAGE_NAME, "@notorious/collaboration-server");
});
