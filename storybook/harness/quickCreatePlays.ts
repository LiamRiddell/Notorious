/// <reference lib="dom" />
/**
 * @module
 * Play steps for quick create (#1726, design specification 4.14): the dot under the pointer grows
 * and the ghost of the next block shows after its delay, and Alt+Shift and an arrow make the same
 * block and line as the press on the dot, as one undo step. Under reduced motion the dot stays
 * at its resting size.
 */
import { expectDefined, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { describeDots, dotOnScreen } from "./dotPoints.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, hoverOnCanvas, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { withReducedMotion } from "./storyMotion.ts";

/**
 * The gap the next block is made at beside its source, in board units.
 */
const GAP = 80;

/**
 * Hovers the middle of block `id` and then its right dot, answering the dot's place on the canvas.
 * Samples how far the dot has grown each frame into `grown`, from the moment the pointer is on it.
 */
async function hoverRightDot(
  state: HarnessState,
  id: string,
  grown: number[],
): Promise<{ readonly x: number; readonly y: number }> {
  const bounds = expectDefined(state.blockBounds(id), `${id}'s bounds`);
  await hoverOnCanvas(state.canvas, { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 });
  // A sticky shows its dots while it is selected (rule D1), so it is selected first.
  state.select([id]);
  await waitUntil(() => (state.overlay()?.dots?.length ?? 0) >= 4, `${id}'s dots`);
  // The dots settle where the selection line puts them (a sticky's stand further out).
  await animationFrames(3);
  const dot = dotOnScreen(state, bounds, "right");
  await hoverOnCanvas(state.canvas, dot);
  for (let frame = 0; frame < 30; frame++) {
    grown.push(state.overlay()?.grownDot?.growth ?? 0);
    await animationFrames(1);
  }
  return dot;
}

/**
 * Hovering a block's right dot grows it from `connection-dot-size` to `connection-dot-hover-size`
 * in steps, never backwards, and shows the ghost of the next block only after its delay.
 */
export async function dotGrowsAndGhostWaits(): Promise<void> {
  const state = await settledHarness();
  const started = performance.now();
  const grown: number[] = [];
  await hoverRightDot(state, "sticky-ask", grown);
  const steps = grown.filter((growth) => growth > 0 && growth < 1);
  expectTrue(steps.length > 0, `the dot grew in steps (${grown.join(", ")})`);
  expectTrue(
    grown.every((growth, at) => at === 0 || growth >= (grown[at - 1] ?? 0)),
    "the dot never shrinks while it is hovered",
  );
  expectTrue((grown.at(-1) ?? 0) === 1, "the dot ends fully grown");
  await waitUntil(() => (state.overlay()?.ghost ?? null) !== null, "the next block's ghost");
  const waited = performance.now() - started;
  expectTrue(waited >= 150, `the ghost waited for its delay (${Math.round(waited)} ms)`);
}

/**
 * Under reduced motion the dot does not grow at all (design specification 4.14): every frame it
 * is hovered shows it at its resting size, and the ghost still shows after its delay.
 */
export async function dotStaysUngrownUnderReducedMotion(): Promise<void> {
  const state = await settledHarness();
  await withReducedMotion(async () => {
    const grown: number[] = [];
    await hoverRightDot(state, "sticky-ask", grown);
    expectTrue(grown.every((growth) => growth === 0), `no growth (${grown.join(", ")})`);
    await waitUntil(() => (state.overlay()?.ghost ?? null) !== null, "the next block's ghost");
  });
}

/**
 * Alt+Shift and an arrow with Ask selected make the sticky beside it, 80 board units on, joined
 * from Ask's right side to its left and selected, exactly as the press on the dot does; one Ctrl+Z
 * takes the block and its line away together.
 */
export async function quickCreateByKeyboard(): Promise<void> {
  const state = await settledHarness();
  const blocks = state.blocks().length;
  const lines = state.connectors().length;
  const ask = expectDefined(state.block("sticky-ask"), "Ask");
  state.select(["sticky-ask"]);
  await animationFrames(2);
  // As a keyboard sends it: the key and its physical code, Alt and Shift held.
  for (const type of ["keydown", "keyup"]) {
    globalThis.dispatchEvent(
      new KeyboardEvent(type, {
        key: "ArrowRight",
        code: "ArrowRight",
        altKey: true,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
        composed: true,
      }),
    );
  }
  await animationFrames(2);
  for (let frame = 0; frame < 90 && state.blocks().length === blocks; frame++) {
    await animationFrames(1);
  }
  // Said when the key did nothing, so the board's own words show why.
  expectTrue(
    state.blocks().length === blocks + 1,
    `the next block (the board said ${JSON.stringify(state.log().slice(-6))})`,
  );
  const made = expectDefined(state.blocks().at(-1), "the new block");
  expectSameList(
    [made.kind, made.x, made.y, made.w],
    ["sticky", ask.x + ask.w + GAP, ask.y, ask.w],
    "a sticky the size of Ask, one gap to its right",
  );
  const line = expectDefined(state.connectors().at(-1), "the joining line");
  expectSameList(
    [line.from, line.fromAnchor, line.to, line.toAnchor],
    ["sticky-ask", "right", made.id, "left"],
    "joined from Ask's right side to the new block's left",
  );
  expectTrue(state.connectors().length === lines + 1, "exactly one line made");
  expectSameList([...state.selection()], [made.id], "the new block selected");
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => state.blocks().length === blocks && state.connectors().length === lines,
    "one undo takes the block and its line",
  );
}

/**
 * Hovers Ask's right dot and clicks it once its ghost shows: a sticky shows its dots while it is
 * selected (rule D1), so it is selected first, and the dots settle where the selection line puts
 * them (a sticky's stand further out) before one is aimed at.
 */
async function pressAsksRightDot(state: HarnessState): Promise<void> {
  const ask = expectDefined(state.blockBounds("sticky-ask"), "Ask's bounds");
  await hoverOnCanvas(state.canvas, { x: ask.x + ask.w / 2, y: ask.y + ask.h / 2 });
  state.select(["sticky-ask"]);
  await waitUntil(() => (state.overlay()?.dots?.length ?? 0) >= 4, "Ask's dots");
  await animationFrames(3);
  const dot = dotOnScreen(state, ask, "right");
  await hoverOnCanvas(state.canvas, dot);
  for (let frame = 0; frame < 90 && (state.overlay()?.ghost ?? null) === null; frame++) {
    await animationFrames(1);
  }
  expectTrue(
    (state.overlay()?.ghost ?? null) !== null,
    `the copy's ghost (${describeDots(state, dot)})`,
  );
  await clickOnCanvas(state.canvas, dot);
}

/**
 * Hovers Ask's right dot: after a moment the copy its click would add shows faintly beside Ask,
 * with the line to it. A click adds that copy, a sticky the size of Ask, joined from Ask's right
 * side to its left and waiting selected; a second click adds another past it, three stickies in a
 * row (#79).
 */
export async function quickCreateFromADot(): Promise<void> {
  const state = await settledHarness();
  const before = state.blocks().length;
  const lines = state.connectors().length;
  await pressAsksRightDot(state);
  await waitUntil(() => state.blocks().length === before + 1, "a copy added");
  const first = expectDefined(state.blocks().at(-1), "the first copy");
  await waitUntil(() => state.edit().phase === "idle", "the copy at rest");
  // The edit may glide the view; a moving view hides the dots.
  await settledHarness();
  await pressAsksRightDot(state);
  await waitUntil(() => state.blocks().length === before + 2, "a second copy added");
  const second = expectDefined(state.blocks().at(-1), "the second copy");
  const ask = expectDefined(state.block("sticky-ask"), "Ask");
  expectSameList(
    [first.kind, first.x, first.y, first.w, second.x, second.y],
    ["sticky", ask.x + ask.w + GAP, ask.y, ask.w, ask.x + 2 * (ask.w + GAP), ask.y],
    "three stickies in a row, 80 apart",
  );
  const made = state.connectors().slice(lines);
  expectSameList(
    made.map((line) => `${line.from} ${line.fromAnchor} ${line.to} ${line.toAnchor}`),
    [`sticky-ask right ${first.id} left`, `sticky-ask right ${second.id} left`],
    "each joined from Ask's right side to its left",
  );
}
