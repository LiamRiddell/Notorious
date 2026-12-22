/// <reference lib="dom" />
/**
 * @module
 * The bar while an agent works on the selection (#83), on the per kind board: the agent takes
 * the selected note and the bar says so and dims; it folds the note and the toggle follows; it
 * lets go and the bar wakes. Over a note and a sticky with the sticky held, Lock locks the note
 * alone and says what it skipped.
 */
import { expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import {
  runsSince,
  selectAndSeeToolbar,
  toolbarAtRest,
  toolbarControl,
  toolbarElement,
  toolbarShown,
} from "./toolbarPlays.ts";

/**
 * The bar's readout of who holds the selection, or null.
 */
function readout(): string | null {
  return toolbarElement().querySelector("[data-held-readout]")?.textContent ??
    null;
}

/**
 * An agent takes the selected note, folds it and lets go: the readout names it, the toggle dims,
 * shows the fold, and wakes when the agent lets go.
 */
export async function agentHoldsAndFolds(): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, "kind-note");
  const toggle = () => toolbarControl("collapse.collapse");
  expectEqual(readout(), null, "nobody holds the note yet");
  state.lockBy("kind-note", "Agent 1");
  await waitUntil(
    () => readout() === "Held by Agent 1",
    "the readout naming the agent",
  );
  expectTrue(toggle().disabled, "the toggle dimmed");
  // The agent folds the note while it holds it.
  state.remote([{
    command: "board.block.collapse",
    input: { ids: ["kind-note"] },
  }]);
  await waitUntil(
    () => toggle().getAttribute("aria-pressed") === "true",
    "the toggle shows it",
  );
  // The agent lets go, as it does when it disconnects.
  state.lockBy(null);
  await waitUntil(
    () => readout() === null && !toggle().disabled,
    "the bar awake again",
  );
  await toolbarAtRest();
}

/**
 * A note and a sticky, the sticky held: Lock locks the note alone and says what it skipped.
 */
export async function partHeldActsOnTheRest(): Promise<void> {
  const state = await settledHarness();
  state.select(["kind-note", "kind-sticky"]);
  await waitUntil(toolbarShown, "the toolbar over both");
  state.lockBy("kind-sticky", "Agent 1");
  await waitUntil(
    () => readout() === "1 of 2 held by Agent 1",
    "the readout counting",
  );
  // Lock acts on the note alone, as one change, and says what it skipped.
  const from = state.log().length;
  toolbarControl("lock.lock").click();
  await waitUntil(
    () => state.block("kind-note")?.locked === true,
    "the note locked",
  );
  expectEqual(
    state.block("kind-sticky")?.locked,
    false,
    "the held sticky left as it was",
  );
  expectSameList(runsSince(state, from), ["board.block.lock"], "one change");
  await waitUntil(
    () =>
      state.log().slice(from).some((event) =>
        event.kind === "say" &&
        event.message === "Skipped 1 of 2 held by Agent 1"
      ),
    "a note saying what was skipped",
  );
  state.lockBy(null);
  await toolbarAtRest();
}
