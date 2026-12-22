import { assertEquals } from "@std/assert";
import { PACKAGE_NAME } from "../module.ts";

Deno.test("mcp-gateway: names itself", () => {
  assertEquals(PACKAGE_NAME, "@notorious/mcp-gateway");
});
