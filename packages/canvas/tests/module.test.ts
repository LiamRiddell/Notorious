import { assertEquals } from "@std/assert";
import { PACKAGE_NAME } from "../module.ts";

Deno.test("canvas: names itself", () => {
  assertEquals(PACKAGE_NAME, "@notorious/canvas");
});
