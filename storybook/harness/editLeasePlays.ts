/// <reference lib="dom" />
/**
 * @module
 * Play steps for the editing lease (#143, ADR-0187): an edit takes the block's editing lock as it
 * opens, renews it while it stays open and lets it go once the typing reached the board; and a
 * block someone else is editing shows their name on its edge and opens nothing, whether the
 * person double clicks it, presses Enter or types over it, saying "Sam is editing this".
 */
import { EDITING_RENEW_MS } from "@notorious/protocol";
import { expectDefined, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, editorOpen, pressOn, typeText, waitUntil } from "./editSteps.ts";
import { clickOnCanvas, doubleClickOnCanvas, pressKey } from "./gestures.ts";
import type { HarnessEvent } from "./fakeBoard/fakeBoardTypes.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * The middle of a block on the canvas.
 */
function middleOf(state: HarnessState, id: string) {
  return expectDefined(state.blockOnScreen(id), `${id} on screen`);
}

/**
 * The lease calls the log holds for a block, in order, as "begin" and "end".
 */
function leasesOf(state: HarnessState, id: string): string[] {
  return state.log().flatMap((event: HarnessEvent) =>
    event.kind === "lease" && event.id === id ? [event.phase] : []
  );
}

/**
 * The messages the board said since entry `from` of the log.
 */
function saidSince(state: HarnessState, from: number): string[] {
  return state.log().slice(from).flatMap((event) => event.kind === "say" ? [event.message] : []);
}

/**
 * A double click opens the editor and begins the lease; it is begun again while the block stays
 * open (every 2 seconds), and Escape ends it once the typing reached the board.
 */
export async function editTakesTheLease(id: string): Promise<void> {
  const state = await settledHarness();
  await doubleClickOnCanvas(state.canvas, middleOf(state, id));
  const view = await editorOf(id);
  await waitUntil(() => leasesOf(state, id).length >= 1, "the lease begun");
  expectSameList(leasesOf(state, id).slice(0, 1), ["begin"], "the first call");
  typeText(view, "!");
  await waitUntil(
    () => leasesOf(state, id).filter((phase) => phase === "begin").length >= 2,
    `the lease renewed within ${EDITING_RENEW_MS * 2} ms`,
  );
  await pressOn(view, "Escape");
  await waitUntil(
    () => leasesOf(state, id).at(-1) === "end",
    "the lease ended",
  );
  expectTrue(!editorOpen(id), "the editor closed");
}

/**
 * Someone else edits the block: a double click, Enter and a typed letter each say who is editing
 * it and open nothing, and the lease is never begun.
 */
export async function someoneElseIsEditing(id: string): Promise<void> {
  const state = await settledHarness();
  // Sam holds the block; each way the person tries to open it is refused in turn.
  state.lockBy(id, "Sam");
  const from = state.log().length;
  await doubleClickOnCanvas(state.canvas, middleOf(state, id));
  await waitUntil(
    () => saidSince(state, from).some((message) => message.startsWith("Sam is editing this")),
    "the toast naming Sam after a double click",
  );
  expectSameList(
    [state.edit().phase, editorOpen(id)],
    ["idle", false],
    "after a double click",
  );
  const afterDouble = state.log().length;
  await clickOnCanvas(state.canvas, middleOf(state, id));
  await pressKey("Enter");
  await waitUntil(
    () =>
      saidSince(state, afterDouble).some((message) => message.startsWith("Sam is editing this")),
    "the toast after Enter",
  );
  const afterEnter = state.log().length;
  await pressKey("H");
  await waitUntil(
    () => saidSince(state, afterEnter).some((message) => message.startsWith("Sam is editing this")),
    "the toast after typing",
  );
  expectSameList(
    [state.edit().phase, editorOpen(id)],
    ["idle", false],
    "after Enter and typing",
  );
  expectSameList(leasesOf(state, id), [], "no lease asked for");
  expectTrue(
    expectDefined(state.block(id), id).text !== "H",
    "the typed letter went nowhere",
  );
  state.lockBy(null);
}

/**
 * The block is let go while the editor is closed: the person then opens it as usual.
 */
export async function opensOnceLetGo(id: string): Promise<void> {
  const state = await settledHarness();
  state.lockBy(id, "Sam");
  await doubleClickOnCanvas(state.canvas, middleOf(state, id));
  await waitUntil(
    () => state.log().some((event) => event.kind === "say"),
    "the toast",
  );
  state.lockBy(null);
  await doubleClickOnCanvas(state.canvas, middleOf(state, id));
  const view = await editorOf(id);
  await pressOn(view, "Escape");
  await waitUntil(
    () => leasesOf(state, id).at(-1) === "end",
    "the lease ended",
  );
}

/**
 * An agent holds the block: the board offers Break lock beside the message, and taking it lifts
 * the lock, asks the board once and opens the editor that was asked for. A person's lock offers
 * nothing to break.
 */
export async function breakAnAgentsLock(id: string): Promise<void> {
  const state = await settledHarness();
  // A person's lock is theirs to let go of: the message names them and offers no action.
  state.lockBy(id, "Sam", "person");
  await doubleClickOnCanvas(state.canvas, middleOf(state, id));
  await waitUntil(
    () => state.log().some((event) => event.kind === "say"),
    "the toast for a person",
  );
  expectTrue(state.lastAction() === null, "no Break lock for a person's lock");
  // An agent's lock offers Break lock.
  state.lockBy(id, "Agent 1", "agent");
  await doubleClickOnCanvas(state.canvas, middleOf(state, id));
  await waitUntil(
    () => state.lastAction()?.label === "Break lock",
    "Break lock offered",
  );
  expectDefined(state.lastAction() ?? undefined, "the action").run();
  const view = await editorOf(id);
  expectTrue(
    state.log().filter((event) => event.kind === "break" && event.id === id)
      .length === 1,
    "the lock broken once",
  );
  await pressOn(view, "Escape");
  await waitUntil(
    () => leasesOf(state, id).at(-1) === "end",
    "the lease ended",
  );
}
