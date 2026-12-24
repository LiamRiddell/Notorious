/**
 * @module
 * The steps of the scenarios about the first setup (#4212): a computer with no vault, the app's
 * window opened on it, and what the person sees over the setup and after it.
 */
import { assertEquals } from "@std/assert";
import { eventually } from "#test-kit";
import { FirstSetup } from "../hands/firstSetup.ts";
import type { StepTable } from "../runner/steps.ts";
import { firstSeen } from "../runner/watch.ts";
import type { World } from "../runner/world.ts";

/**
 * The newer version, higher than any the app will have.
 */
const NEWER = "999.0.0";

/**
 * The title of the update notice.
 */
const NOTICE = `Notorious ${NEWER} is ready`;

/**
 * How long the setup is watched for a notice that must not come.
 */
const NOTICE_WATCH_MS = 5_000;

/**
 * The buttons that take a person through the setup, in order.
 */
const SETUP_BUTTONS = ["Get started", "Create vault", "Skip", "Skip for now"];

/**
 * Adds to `steps` what a person does and sees in the first setup.
 */
export function setupSteps(steps: StepTable<World>): void {
  // The world starts with no vault, which is what a new computer is to the app.
  steps.defineStep(
    "a new computer and a newer version that is ready",
    (world) => world.hands(FirstSetup).readyUpdate(NEWER),
  );
  steps.defineStep(
    "I open Notorious for the first time",
    (world) => world.hands(FirstSetup).opensApp(),
  );
  steps.defineStep("I finish the first setup", async (world) => {
    await world.hands(FirstSetup).opensApp();
    for (const name of SETUP_BUTTONS) await world.person.presses(name);
  });
  steps.defineStep(
    "the button that starts the setup is not covered by anything",
    async (world) => {
      const covers = await firstSeen(async () => {
        const over = await world.hands(FirstSetup).coversOver("Get started");
        return over.length === 0 ? null : over;
      });
      assertEquals(covers, null, "something lies over the button");
    },
  );
  steps.defineStep("the update notice is not on the screen", async (world) => {
    const seen = await firstSeen(
      async () => await world.hands(FirstSetup).seesWords(NOTICE) ? NOTICE : null,
      NOTICE_WATCH_MS,
    );
    assertEquals(seen, null, "the update notice is on the screen");
  });
  steps.defineStep("the update notice says that the newer version is ready", async (world) => {
    await eventually(() => world.hands(FirstSetup).seesWords(NOTICE), "the update notice to come");
  });
}
