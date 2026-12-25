/**
 * @module
 * The steps of the scenarios about how a control answers (#4181, ADR-0692): hover, press and focus
 * on the app's page, a dialog's footer, and the check that names a part with no pressed rule.
 */
import { dirname, join } from "@std/path";
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { present } from "#test-kit";
import { CONTROLS } from "../../tools/boardChecks/controlStates.ts";
import { KIT_SHEET } from "../../tools/style/controlStates.ts";
import { checkRepository, REPOSITORY_ROOT } from "../../tools/style/main.ts";
import type { Violation } from "../../tools/style/rules.ts";
import { PageControls } from "../hands/controls.ts";
import type { StepTable } from "../runner/steps.ts";
import type { World } from "../runner/world.ts";

/**
 * A class no part of the kit has.
 */
const NEW_PART = "nui-scenario-part__button";

/**
 * What the style check found in each scenario's repository.
 */
const findings = new WeakMap<World, readonly Violation[]>();

/**
 * Where the scenario's own small repository is.
 */
const repositoryOf = (world: World): string => join(world.root, "repository");

/**
 * Adds to `steps` what a person does to a control and sees it answer.
 */
export function controlsSteps(steps: StepTable<World>): void {
  for (const control of CONTROLS) {
    steps.defineStep(`${control} at rest`, async (world) => {
      await world.makeBoard("Control states");
      await world.hands(PageControls).reaches(control);
    });
  }
  steps.defineStep(
    "the pointer is over it",
    async (world) => await world.hands(PageControls).pointsAt(),
  );
  steps.defineStep("its fill changes", async (world) => {
    assertEquals(await world.hands(PageControls).answerFault(), null);
  });
  steps.defineStep("the button is held", async (world) => await world.hands(PageControls).holds());
  steps.defineStep("its fill or its scale changes again", async (world) => {
    assertEquals(await world.hands(PageControls).answerFault(), null);
  });
  focusSteps(steps);
  checkSteps(steps);
}

/**
 * Adds the steps of the focus ring and of a dialog's footer.
 */
function focusSteps(steps: StepTable<World>): void {
  steps.defineStep("each interactive part in the kit states story", async (world) => {
    await world.makeVault();
    assertNotEquals(await world.hands(PageControls).showsKitParts(), [], "the story has no parts");
  });
  steps.defineStep(
    "it takes keyboard focus",
    async (world) => await world.hands(PageControls).focusesKitParts(),
  );
  steps.defineStep(
    "it shows a 2 px ring with a 2 px gap in the ring color",
    async (world) => assertEquals(await world.hands(PageControls).ringFaults(), []),
  );
  steps.defineStep("any dialog with two buttons", async (world) => {
    await world.makeBoard("Control states");
    await world.hands(PageControls).opensDialog();
  });
  steps.defineStep("both labels have the same size, line height and weight", async (world) => {
    assertEquals(await world.hands(PageControls).footerFault(), null);
  });
}

/**
 * Adds the steps of the style check, run whole over a repository that holds the kit's sheet alone.
 */
function checkSteps(steps: StepTable<World>): void {
  steps.defineStep("a part with a button and no row in the pressed table", async (world) => {
    const sheet = join(repositoryOf(world), KIT_SHEET);
    const shipped = await Deno.readTextFile(join(REPOSITORY_ROOT, KIT_SHEET));
    await Deno.mkdir(dirname(sheet), { recursive: true });
    await Deno.writeTextFile(sheet, `${shipped}\n.${NEW_PART} { cursor: pointer; }\n`);
  });
  steps.defineStep("the check runs", async (world) => {
    findings.set(world, await checkRepository(repositoryOf(world)));
  });
  steps.defineStep("it fails and names the part", (world) => {
    // A warning lets the check pass, so only what fails it counts.
    const failing = present(findings.get(world), "what the check found")
      .filter(({ rule, severity }) => rule === "control-states" && severity !== "warning");
    assert(failing.length > 0, "the check passed");
    for (const { message } of failing) assert(message.includes(NEW_PART), message);
    return Promise.resolve();
  });
}
