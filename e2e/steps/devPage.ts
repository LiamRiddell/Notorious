/**
 * @module
 * The steps of the development page (`e2e/scenarios/dev/dev-page.feature`). What each outcome
 * means is checked by `tools/tests/devPageChecks.ts`, which the tests of the page share.
 */
import { assert, assertEquals, assertMatch } from "@std/assert";
import {
  askTheBoard,
  assertNoSourcePlaces,
  assertNoWordOfAnAgent,
  assertOnlyTheApp,
  assertRunsOnlyDeno,
  assertSaidWhyOnce,
  assertStartedNothingElse,
  saveBoardPart,
  saveHomePart,
  saveUnpatchable,
  shows,
  untilBuilt,
} from "../../tools/tests/devPageChecks.ts";
import { BUILD_LIMIT_MS, seen } from "../../tools/tests/realDevPage.ts";
import type { DevPageRun } from "../runner/devPage.ts";
import type { StepTable } from "../runner/steps.ts";
import type { World } from "../runner/world.ts";

/**
 * Checks that the saved change is on the page, before and after the whole build that follows it,
 * and that the page has loaded `loads` times by then.
 */
async function assertArrived(dev: DevPageRun, loads: number): Promise<void> {
  await seen(dev.tab.page, "the change", shows(dev.saved), BUILD_LIMIT_MS);
  await untilBuilt(dev.served.address, dev.saved);
  assertEquals(await dev.tab.loads(), loads, "how many times the page loaded");
  assert(await dev.tab.page.evaluate<boolean>(shows(dev.saved)), "the change is still shown");
}

/**
 * Running the task on a machine without the claude command.
 */
function startSteps(steps: StepTable<World>): void {
  steps.defineStep("no claude command is installed", (world) => world.dev.hasNoPrograms());
  steps.defineStep("I run the development page", async (world) => {
    // Both scenarios are about a machine without the command; one says so only in its name.
    await world.dev.hasNoPrograms();
    await world.dev.runs();
  });
  steps.defineStep("it starts with no word about an agent", (world) => {
    const said = world.dev.served.output();
    assertMatch(said, /The app is at http:\/\/127\.0\.0\.1:\d+\//);
    assertNoWordOfAnAgent(said);
    return Promise.resolve();
  });
  steps.defineStep("it may run no program it does not need", () => assertRunsOnlyDeno());
  steps.defineStep("it serves the app", async (world) => {
    const response = await fetch(world.dev.served.address);
    assertEquals(response.status, 200);
    assertMatch(await response.text(), /<div id="root">/);
  });
  steps.defineStep(
    "its output says nothing about a developer agent",
    (world) => {
      assertNoWordOfAnAgent(world.dev.served.output());
      return Promise.resolve();
    },
  );
  steps.defineStep(
    "it starts no program other than its own page server and bundler",
    async (world) => {
      await assertRunsOnlyDeno();
      assertStartedNothingElse(world.dev.served.output());
    },
  );
}

/**
 * Saving a part while the page is open.
 */
function saveSteps(steps: StepTable<World>): void {
  steps.defineStep("the development page is open", (world) => world.dev.opens("home"));
  steps.defineStep("the development page is open on a board", (world) => world.dev.opens("board"));
  steps.defineStep("I save a change to a part", (world) => world.dev.saves(saveHomePart));
  steps.defineStep("I save a change to a part the page shows", async (world) => {
    await world.dev.tab.page.evaluate(
      `window.testKept = document.querySelector("[data-board-zoom]")`,
    );
    await world.dev.saves(saveBoardPart);
  });
  steps.defineStep(
    "I save a change that cannot be patched in place",
    (world) => world.dev.saves(saveUnpatchable),
  );
  // One load: the save itself reached the page, and no build had to reload it.
  steps.defineStep("the page shows the change", (world) => assertArrived(world.dev, 1));
  steps.defineStep("the page shows the change without reloading", async (world) => {
    await assertArrived(world.dev, 1);
    assert(
      await world.dev.tab.page.evaluate<boolean>(
        `document.querySelector("[data-board-zoom]") === window.testKept`,
      ),
      "the part is the same element as before the save",
    );
  });
  steps.defineStep("the page reloads", (world) => assertArrived(world.dev, 2));
  steps.defineStep(
    "the console says once why it reloaded",
    (world) => assertSaidWhyOnce(world.dev.tab),
  );
}

/**
 * What the page holds beside the app, and what it answers a script.
 */
function pageSteps(steps: StepTable<World>): void {
  steps.defineStep(
    "nothing on the page is there but the app",
    (world) => assertOnlyTheApp(world.dev.tab),
  );
  steps.defineStep(
    "the page holds no element the app did not draw",
    (world) => assertOnlyTheApp(world.dev.tab),
  );
  steps.defineStep(
    "no host element carries a source place attribute",
    (world) => assertNoSourcePlaces(world.dev.tab),
  );
  // The question goes to a real open board, by every event name the page listens for.
  steps.defineStep("a board is open", (world) => world.dev.opens("board"));
  steps.defineStep(
    "a script sends a board inspection event",
    (world) => world.dev.asks(askTheBoard),
  );
  steps.defineStep(
    "the event comes back with no answer",
    (world) => {
      assertEquals(world.dev.answers, []);
      return Promise.resolve();
    },
  );
}

/**
 * Adds the steps of the development page to `steps`.
 */
export function devPageSteps(steps: StepTable<World>): void {
  startSteps(steps);
  saveSteps(steps);
  pageSteps(steps);
}
