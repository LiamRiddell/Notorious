/**
 * @module
 * The steps of the scenarios about Settings (#4159): opening one of its pages, and the dialogs
 * that open over it. They are done and seen in the window alone.
 */
import { assertEquals } from "@std/assert";
import { eventually } from "#test-kit";
import { type StepTable, textAt } from "../runner/steps.ts";
import type { World } from "../runner/world.ts";

/**
 * Adds to `steps` what a person does and sees in Settings.
 */
export function settingsSteps(steps: StepTable<World>): void {
  steps.defineStep("Settings is open on {word} with a vault open", async (world, args) => {
    await world.makeVault();
    await world.person.opensSettings(textAt(args, 0));
  });
  steps.defineStep("I press Add agent", (world) => world.person.presses("Add agent"));
  steps.defineStep("the dialog is open", async (world) => {
    await eventually(() => world.person.seesDialog(), "a dialog opening");
  });
  // Every row is asked for, so a strip left bright anywhere fails and the failure lists it.
  steps.defineStep(
    "the dimming covers the settings card from its top edge to its bottom edge",
    async (world) => {
      assertEquals(await world.person.undimmedRows(), [], "rows of the card are not dimmed");
    },
  );
}
