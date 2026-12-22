import { assertEquals } from "@std/assert";
import { PACKAGE_NAME } from "../module.ts";

Deno.test("solve-engine: names itself", () => {
  assertEquals(PACKAGE_NAME, "@notorious/solve-engine");
});
