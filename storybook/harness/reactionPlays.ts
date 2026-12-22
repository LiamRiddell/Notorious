/// <reference lib="dom" />
/**
 * @module
 * Reactions (#232, ADR-0184), on the sticky colors board: three plain stickies (`sticky-a` to
 * `sticky-c`) on the bottom row. Others react with an emoji and the pills draw under the sticky,
 * the person's own marked; the toolbar's Add reaction button opens a short row of emoji and a
 * search, and pressing a thumbs up adds the person's reaction and, pressed again, takes it back;
 * a press on a pill does the same; the pointer on a pill names who reacted; and a locked sticky
 * takes reactions all the same. The right-click menu has no React row since its rows follow the
 * reference whiteboard's (ADR-0417 addendum, rule N1), so a sticky's menu, locked or not, offers
 * none.
 */
import { type ReactionPill, reactionPills } from "@notorious/canvas";
import type { Reactor } from "@notorious/protocol";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, hoverOnCanvas, rightClickOnCanvas } from "./gestures.ts";
import { menuOpen, menuPanels } from "./menuPlays.ts";
import type { HarnessState } from "./harnessState.ts";
import { runsSince, selectAndSeeToolbar, toolbarControl, toolbarControls } from "./toolbarPlays.ts";

const STICKY = "sticky-a";
const LOCKED = "sticky-b";
const THUMBS_UP = "\u{1F44D}";
const HEART = "\u2764\uFE0F";
const PARTY = "\u{1F389}";
const ROCKET = "\u{1F680}";
const ME: Reactor = { kind: "person", name: "Sam" };

/**
 * One reaction as a `board.block.react` call.
 */
function react(id: string, emoji: string, on = true) {
  return { command: "board.block.react", input: { id, emoji, on } };
}

/**
 * Puts the bottom row of stickies in view with room under them for the pills.
 */
function showTheRow(state: HarnessState): void {
  state.setCamera({ x: -100, y: 420, zoom: 1 });
}

/**
 * The pills drawn under block `id` now.
 */
function pillsOf(state: HarnessState, id: string): ReactionPill[] {
  const row = state.overlay()?.reactionRows?.find((entry) => entry.id === id);
  return row === undefined ? [] : reactionPills(row, state.camera(), ME);
}

/**
 * The pill for `emoji` under block `id`.
 */
function pillFor(state: HarnessState, id: string, emoji: string): ReactionPill {
  return expectDefined(
    pillsOf(state, id).find((pill) => pill.emoji === emoji),
    `the ${emoji} pill`,
  );
}

/**
 * The people who reacted to block `id` with `emoji`, by name.
 */
function whoReacted(state: HarnessState, id: string, emoji: string): string[] {
  const reaction = state.block(id)?.reactions?.find((entry) => entry.emoji === emoji);
  return (reaction?.by ?? []).map((reactor) => reactor.name);
}

/**
 * The middle of a pill on the screen.
 */
function middleOf(pill: ReactionPill): { x: number; y: number } {
  return { x: pill.box.x + pill.box.w / 2, y: pill.box.y + pill.box.h / 2 };
}

/**
 * Opens the Add reaction button's picker and answers its menu. The bar's button opens the quick
 * row of emoji as a menu of checkable rows, each named by its emoji's name.
 */
async function openPicker(): Promise<HTMLElement> {
  toolbarControl("react.react").click();
  await waitUntil(
    () => document.querySelector('[role="menu"] [role="menuitemradio"]') !== null,
    "the picker",
  );
  return expectDefined(
    document.querySelector<HTMLElement>('[role="menu"]') ?? undefined,
    "the picker",
  );
}

/**
 * Presses the emoji named `name` in the open picker and waits for the picker to leave, so the
 * next press of the button opens a new one and not the one that is closing.
 */
async function choose(picker: HTMLElement, name: string): Promise<void> {
  const button = picker.querySelector<HTMLElement>(`[aria-label="${name}"]`);
  expectDefined(button ?? undefined, `the ${name} choice`).click();
  await waitUntil(() => !menuOpen(), "the picker closed");
}

/**
 * Others and the person react to a sticky: the pills read the counts in a stable order, the
 * person's own is marked, and the pointer on a pill names who reacted.
 */
export async function reactionsUnderASticky(): Promise<void> {
  const state = await settledHarness();
  showTheRow(state);
  expectTrue(
    state.remote([react(STICKY, THUMBS_UP)], "Ava"),
    "Ava's thumbs up",
  );
  expectTrue(state.remote([react(STICKY, THUMBS_UP)], "Bo"), "Bo's thumbs up");
  expectTrue(state.remote([react(STICKY, HEART)], "Ava"), "Ava's heart");
  state.run("board.block.react", { id: STICKY, emoji: PARTY, on: true });
  await waitUntil(
    () => pillsOf(state, STICKY).length === 3,
    "three pills under the sticky",
  );
  expectSameList(
    pillsOf(state, STICKY).map((pill) => [pill.emoji, pill.count, pill.mine].join(":")),
    [`${HEART}:1:false`, `${PARTY}:1:true`, `${THUMBS_UP}:2:false`],
    "the pills: emoji, how many, and whether they are mine",
  );
  // The pointer on the thumbs up names Ava and Bo.
  await hoverOnCanvas(
    state.canvas,
    middleOf(pillFor(state, STICKY, THUMBS_UP)),
  );
  await waitUntil(
    () => state.overlay()?.reactionHover?.emoji === THUMBS_UP,
    "the hover on the thumbs up",
  );
  expectEqual(
    state.canvas.style.cursor,
    "pointer",
    "the pointer cursor on a pill",
  );
  expectSameList(
    whoReacted(state, STICKY, THUMBS_UP),
    ["Ava", "Bo"],
    "who reacted",
  );
}

/**
 * The toolbar's button adds the person's thumbs up as one change and, pressed again, takes it
 * back; a press on the pill adds it again, and the search finds an emoji by its name.
 */
export async function addAndRemoveAThumbsUp(): Promise<void> {
  const state = await settledHarness();
  showTheRow(state);
  expectTrue(
    state.remote([react(STICKY, THUMBS_UP)], "Ava"),
    "Ava's thumbs up",
  );
  await selectAndSeeToolbar(state, STICKY);
  expectTrue(
    toolbarControls().includes("react.react"),
    "the bar offers Add reaction",
  );
  const added = state.log().length;
  await choose(await openPicker(), "Thumbs up");
  await waitUntil(
    () => whoReacted(state, STICKY, THUMBS_UP).includes("Sam"),
    "my thumbs up",
  );
  expectSameList(
    runsSince(state, added),
    ["board.block.react"],
    "one change for the press",
  );
  expectSameList(
    whoReacted(state, STICKY, THUMBS_UP),
    ["Ava", "Sam"],
    "Ava's stays",
  );
  await waitUntil(
    () => pillFor(state, STICKY, THUMBS_UP).mine,
    "the pill marked mine",
  );
  // The same emoji again takes only my own back.
  await choose(await openPicker(), "Thumbs up");
  await waitUntil(
    () => !whoReacted(state, STICKY, THUMBS_UP).includes("Sam"),
    "my thumbs up taken back",
  );
  expectSameList(
    whoReacted(state, STICKY, THUMBS_UP),
    ["Ava"],
    "Ava's thumbs up stays",
  );
  await pillAddsAndTakesBackMine(state);
  await findByName(state);
}

/**
 * A press on the thumbs up pill adds the person's own; another press takes it back.
 */
async function pillAddsAndTakesBackMine(state: HarnessState): Promise<void> {
  await clickOnCanvas(
    state.canvas,
    middleOf(pillFor(state, STICKY, THUMBS_UP)),
  );
  await waitUntil(
    () => whoReacted(state, STICKY, THUMBS_UP).includes("Sam"),
    "mine, by the pill",
  );
  await clickOnCanvas(
    state.canvas,
    middleOf(pillFor(state, STICKY, THUMBS_UP)),
  );
  await waitUntil(
    () => !whoReacted(state, STICKY, THUMBS_UP).includes("Sam"),
    "mine taken back",
  );
}

/**
 * Typing part of a name in the picker's search shows the emoji whose name holds it.
 */
async function findByName(state: HarnessState): Promise<void> {
  const picker = await openPicker();
  const input = expectDefined(
    picker.querySelector("input") ?? undefined,
    "the search",
  );
  const setValue = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  expectDefined(setValue, "the input's value setter").call(input, "rocket");
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await waitUntil(
    () => picker.querySelectorAll("[data-choice]").length === 1,
    "only the rocket found",
  );
  await choose(picker, "Rocket");
  await waitUntil(
    () => whoReacted(state, STICKY, ROCKET).includes("Sam"),
    "my rocket",
  );
}

/**
 * A sticky locked in place takes the person's reaction, and stays locked.
 */
export async function lockedStickyTakesAReaction(): Promise<void> {
  const state = await settledHarness();
  showTheRow(state);
  state.run("board.block.lock", { ids: [LOCKED] });
  await waitUntil(
    () => state.block(LOCKED)?.locked === true,
    "the sticky locked",
  );
  await selectAndSeeToolbar(state, LOCKED);
  expectTrue(
    toolbarControls().includes("react.react"),
    "a locked sticky's bar offers reactions",
  );
  // The reaction goes through, and the block is still locked afterwards.
  await choose(await openPicker(), "Thumbs up");
  await waitUntil(
    () => whoReacted(state, LOCKED, THUMBS_UP).includes("Sam"),
    "my thumbs up",
  );
  expectTrue(
    state.block(LOCKED)?.locked === true,
    "the sticky is still locked",
  );
  await waitUntil(
    () => pillsOf(state, LOCKED).length === 1,
    "the pill under the locked sticky",
  );
}

/**
 * The names of the rows of the open menu's first panel, in order.
 */
function menuRowNames(): string[] {
  return [...(menuPanels()[0]?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])]
    .map((row) => (row.textContent ?? "").trim());
}

/**
 * Right-clicks block `id` and answers the names of the rows of the menu it opens.
 */
async function menuRowsOf(state: HarnessState, id: string): Promise<string[]> {
  // The camera has moved to the row; its blocks are on screen once a frame has drawn them.
  await animationFrames(2);
  await rightClickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(id), `${id} on screen`),
  );
  await waitUntil(menuOpen, "the menu of the sticky");
  return menuRowNames();
}

/**
 * The right-click menu of a sticky has the rows the reference whiteboard's menu has and no React
 * row: the reaction left the menu with the rows beyond the reference whiteboard's core (ADR-0417
 * addendum, rule N1), and the bar's button is its way in.
 */
export async function contextMenuHasNoReactRow(): Promise<void> {
  const state = await settledHarness();
  showTheRow(state);
  const rows = await menuRowsOf(state, STICKY);
  expectTrue(rows.some((row) => row.startsWith("Add comment")), "the menu's own rows are drawn");
  expectTrue(!rows.some((row) => row.startsWith("React")), "no React row in the menu");
}

/**
 * A locked sticky's menu has no React row either, though its rows are dimmed Locked; the bar's
 * button still takes the reaction (`lockedStickyTakesAReaction`).
 */
export async function lockedMenuHasNoReactRow(): Promise<void> {
  const state = await settledHarness();
  showTheRow(state);
  state.run("board.block.lock", { ids: [LOCKED] });
  await waitUntil(
    () => state.block(LOCKED)?.locked === true,
    "the sticky locked",
  );
  const rows = await menuRowsOf(state, LOCKED);
  expectTrue(rows.some((row) => row.startsWith("Unlock")), "the locked menu's own rows are drawn");
  expectTrue(!rows.some((row) => row.startsWith("React")), "no React row in the locked menu");
}
