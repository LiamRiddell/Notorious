import { assertEquals } from "@std/assert";
import { DIAGRAM_THEMES, PACKAGE_NAME } from "../module.ts";

Deno.test("diagrams: names itself and the themes it draws in", () => {
  assertEquals(PACKAGE_NAME, "@notorious/diagrams");
  assertEquals([...DIAGRAM_THEMES], ["light", "dark"]);
});
