/**
 * @module
 * Runs the Core API conformance scenario (tools/coreConformance.ts) as part of the tests, so
 * a core that sends anything its published contract does not describe fails `deno task verify`.
 */
import { assertEquals } from "@std/assert";
import { runConformance } from "../coreConformance.ts";

Deno.test("core conformance: the real core keeps the Core API contract through plain JSON", async () => {
  const steps = await runConformance();
  assertEquals(steps.map((step) => [step.name, step.problem]), [
    ["follow the app, a vault and a board", null],
    ["edit, see the patch and results, undo", null],
    ["stop following a board", null],
    ["refuse by code", null],
  ]);
});
