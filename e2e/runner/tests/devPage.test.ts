/**
 * The development page of a scenario (#4172), where it needs no browser: a step that asks for
 * something no step made is refused, and closing stops what was started, or nothing.
 */
import { assertEquals, assertRejects, assertThrows } from "@std/assert";
import { DevPageRun } from "../devPage.ts";
import { ScenarioError } from "../gherkin.ts";

Deno.test("dev page run: a step that asks for what no step made is refused by name", async () => {
  const dev = new DevPageRun();
  assertThrows(() => dev.served, ScenarioError, "no development page yet");
  assertThrows(() => dev.copy, ScenarioError, "no copy of the repository yet");
  assertThrows(() => dev.tab, ScenarioError, "no open development page yet");
  assertThrows(() => dev.saved, ScenarioError, "no saved change yet");
  assertThrows(() => dev.answers, ScenarioError, "no question to the board yet");
  let edited = false;
  await assertRejects(() =>
    dev.saves(() => {
      edited = true;
      return Promise.resolve("x");
    }), ScenarioError);
  assertEquals(edited, false, "nothing is saved with no copy to save it in");
  await dev.close();
});

Deno.test("dev page run: with no page open it keeps no evidence, and closes twice", async () => {
  const folder = await Deno.makeTempDir();
  try {
    const dev = new DevPageRun();
    await dev.hasNoPrograms();
    await dev.hasNoPrograms();
    assertEquals(await dev.keeps(`${folder}/evidence`, "nothing failed"), false);
    assertEquals([...Deno.readDirSync(folder)], []);
    await dev.close();
    await dev.close();
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});
