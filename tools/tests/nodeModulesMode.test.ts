/**
 * @module
 * The workspace reads `node_modules` as `deno install` left it (ADR-0608). In `auto` mode every
 * worker a test starts checks the whole install under a lock all Deno processes share, so a bare
 * `deno test` of a file that starts the core missed its 30 second first ping (#3176). These tests
 * hold the setting in the root `deno.json`, the flag verify passes, and the same reading of hostile
 * and malformed configuration text.
 */
import { assertEquals } from "@std/assert";
import * as v from "valibot";
import { TEST_NODE_MODULES } from "../verify.ts";

const CONFIGURATION = v.object({ nodeModulesDir: v.optional(v.unknown()) });

/**
 * The `nodeModulesDir` a configuration text sets, or `undefined` when it sets none or the text is
 * not a configuration object.
 */
function nodeModulesModeOf(text: string): unknown {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return undefined;
  }
  const result = v.safeParse(CONFIGURATION, parsed);
  return result.success ? result.output.nodeModulesDir : undefined;
}

Deno.test("the workspace sets nodeModulesDir to manual, as verify's tests step does", async () => {
  const text = await Deno.readTextFile(new URL("../../deno.json", import.meta.url));
  assertEquals(nodeModulesModeOf(text), "manual");
  assertEquals(TEST_NODE_MODULES, "--node-modules-dir=manual");
});

Deno.test("nodeModulesModeOf reads the mode, and nothing from text that is not a configuration", () => {
  assertEquals(nodeModulesModeOf('{ "nodeModulesDir": "auto" }'), "auto");
  assertEquals(nodeModulesModeOf("{}"), undefined);
  for (const hostile of ["", "[]", "null", "{", '{"__proto__": {"nodeModulesDir": "manual"}}']) {
    assertEquals(nodeModulesModeOf(hostile), undefined, hostile);
  }
});
