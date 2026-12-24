/**
 * The person with no window (#4159): what only a window can do fails and says which tag the
 * scenario needs, so such a step never passes quietly.
 */
import { assertEquals, assertRejects } from "@std/assert";
import { ScenarioError } from "../gherkin.ts";
import { CorePerson } from "../person.ts";

Deno.test("person: what only a window can do fails without one, and never asks the core", async () => {
  let asked = 0;
  const refuses = () => {
    asked++;
    throw new ScenarioError("scenario.invalid", "asked for a place");
  };
  const person = new CorePerson(refuses, refuses, () => "one");
  const acts = [
    () => person.opensSticky(),
    () => person.types(),
    () => person.opensSettings(),
    () => person.presses(),
    () => person.seesDialog(),
    () => person.undimmedRows(),
    () => Promise.resolve().then(() => person.page),
  ];
  for (const act of acts) {
    const error = await assertRejects(act, ScenarioError, "Tag the scenario @window");
    assertEquals(error.problem, "scenario.step.needs-window");
  }
  assertEquals(asked, 0);
});
