/// <reference lib="dom" />
/**
 * @module
 * Plays of a removed block fading out instead of vanishing (#3031, ADR-0514): a deleted sticky is
 * drawn at a share between nothing and whole in the first frames and gone once the fade ends, it
 * is out of the board and every hit test at once, an undo during the fade brings it back whole as
 * one card, and with motion reduced it goes in the frame the board removes it.
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { hideSprint } from "./frameFadePlays.ts";
import { animationFrames, clickOnCanvas, doubleClickOnCanvas, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * The block every play removes: the per kind board's sticky.
 */
const STICKY = "kind-sticky";

/**
 * The cards drawn for block `id`.
 */
function cardsOf(id: string): Element[] {
  return [...document.querySelectorAll(`[data-block="${CSS.escape(id)}"]`)];
}

/**
 * The opacity of the sticky's card now: 0 when no card is drawn.
 */
function opacityOf(id: string): number {
  const card = cardsOf(id)[0];
  return card === undefined ? 0 : Number.parseFloat(getComputedStyle(card).opacity);
}

/**
 * One reading of a card's opacity and the time it was read.
 */
interface Reading {
  readonly at: number;
  readonly opacity: number;
}

/**
 * Readings of block `id`'s card taken on every animation frame from now until stopped, so the whole
 * life of a fade is on record whatever a slow frame does to a play's own timing. `onReading` hears
 * each one as it is taken, in the frame itself.
 */
class Watch {
  readonly seen: Reading[] = [];
  readonly #id: string;
  readonly #onReading: (opacity: number) => void;
  #on = true;

  constructor(id: string, onReading: (opacity: number) => void = () => {}) {
    this.#id = id;
    this.#onReading = onReading;
    this.#tick();
  }

  /**
   * Stops taking readings.
   */
  stop(): void {
    this.#on = false;
  }

  #tick = (): void => {
    if (!this.#on) return;
    const opacity = opacityOf(this.#id);
    this.seen.push({ at: performance.now(), opacity });
    this.#onReading(opacity);
    requestAnimationFrame(this.#tick);
  };

  /**
   * Waits until the card has been seen drawn and then let go (or `limit` ms pass), stops, and
   * answers the readings from the last whole one on: the fade and nothing before it.
   */
  async fade(limit = 4000): Promise<Reading[]> {
    const started = performance.now();
    const gone = () => {
      const last = this.seen.at(-1);
      return last !== undefined && last.opacity === 0 && this.seen.some((one) => one.opacity > 0);
    };
    while (!gone() && performance.now() - started < limit) await animationFrames(1);
    this.stop();
    const whole = this.seen.findLastIndex((one) => one.opacity > 0.98);
    return this.seen.slice(Math.max(0, whole));
  }
}

/**
 * Whether a series only falls, within a rounding step.
 */
function onlyFalls(seen: readonly Reading[]): boolean {
  return seen.every((one, at) => at === 0 || one.opacity <= (seen[at - 1]?.opacity ?? 1) + 0.001);
}

/**
 * Whether the readings show a fade: whole at the start, then either a share between nothing and
 * whole or a frame so slow (over 100 ms) that a share could not be read.
 */
function fades(seen: readonly Reading[]): boolean {
  const slow = seen.some((one, at) => at > 0 && one.at - (seen[at - 1]?.at ?? 0) > 100);
  return (seen[0]?.opacity ?? 0) > 0.98 &&
    (slow || seen.some((one) => one.opacity > 0.02 && one.opacity < 0.98));
}

/**
 * The readings as words, for a failure's message.
 */
function words(seen: readonly Reading[]): string {
  return seen.map((one) => one.opacity.toFixed(2)).join(", ");
}

/**
 * Selects the sticky, gives the board the keyboard and presses Delete, answering once the board no
 * longer has the block: the place on screen it was drawn at, its words, and a watch on its card
 * that began before the key.
 */
async function deleteSticky(state: HarnessState) {
  const said = state.block(STICKY)?.text ?? "";
  const at = expectDefined(state.blockOnScreen(STICKY), "the sticky is on screen");
  expectTrue(state.kitCardsDrawn(), "the kit's cards are drawn at this zoom");
  expectTrue(opacityOf(STICKY) > 0.98, "the sticky is drawn whole before the delete");
  state.select([STICKY]);
  expectDefined(state.canvas.parentElement ?? undefined, "the board's element").focus();
  await animationFrames(2);
  const rest = state.scene().dirtyBlocks.size;
  const watch = new Watch(STICKY);
  await pressKey("Delete");
  await waitUntil(() => state.block(STICKY) === undefined, "the board removes the sticky");
  expectTrue(!state.selection().includes(STICKY), "the deleted block is no longer selected");
  expectTrue(
    !state.blocks().some((block) => block.id === STICKY),
    "the board's own list, which the screen reader mirror reads, no longer has it",
  );
  return { at, said, watch, rest };
}

/**
 * Reads what the scene owes a draw a few frames after a fade is over. A block let go but still
 * marked as owed a draw keeps the whole board culling on every frame, which costs every pan and
 * zoom, so no id may name a block that is not on the board and, when `rest` is given, no more may
 * be owed than at rest.
 */
async function culledAtRest(state: HarnessState, rest: number | null, what: string): Promise<void> {
  await animationFrames(3);
  const owed = [...state.scene().dirtyBlocks];
  const gone = owed.filter((id) => state.block(id) === undefined);
  expectTrue(
    gone.length === 0,
    `${what}: ${gone.join(", ")} is owed a draw but is not on the board`,
  );
  expectTrue(
    rest === null || owed.length <= rest,
    `${what}: ${owed.length} owed a draw (${owed.join(", ")}), at rest ${rest}`,
  );
}

/**
 * A deleted sticky fades: whole, then a share between, falling to nothing; never in the board or
 * under a press while it fades, and once the fade is over no card is left.
 */
export async function removedFadesOut(): Promise<void> {
  const state = await settledHarness();
  const { at, said, watch, rest } = await deleteSticky(state);
  const seen = await watch.fade();
  await culledAtRest(state, rest, "after the fade");
  expectTrue(fades(seen), `the sticky fades, not at once (opacity: ${words(seen)})`);
  expectTrue(onlyFalls(seen), `the opacity only falls (${words(seen)})`);
  expectEqual(opacityOf(STICKY), 0, "the card is let go once the fade ends");
  await clickOnCanvas(state.canvas, at);
  expectTrue(!state.selection().includes(STICKY), "a press where it was selects nothing");
  expectEqual(state.block(STICKY), undefined, "the board has no such block");
  expectEqual(state.concealed(STICKY), false, "the block is not kept hidden either");
  // The screen reader mirror reads the board, so it never names a block that is only drawn.
  const mirror = document.querySelector("[data-board-mirror]");
  expectTrue(
    mirror === null || said === "" || !(mirror.textContent ?? "").includes(said),
    "the screen reader mirror does not name the removed block",
  );
}

/**
 * Delete and undo while it fades: the sticky is back in the board, drawn whole, as one card, and
 * stays so.
 */
export async function undoDuringRemovedFade(): Promise<void> {
  const state = await settledHarness();
  const { watch, rest } = await deleteSticky(state);
  await pressKey("z", { ctrlKey: true });
  await waitUntil(() => state.block(STICKY) !== undefined, "the undo brings the sticky back");
  await waitUntil(
    () => cardsOf(STICKY).length === 1 && opacityOf(STICKY) > 0.98,
    "one whole card is drawn again",
  );
  await animationFrames(3);
  expectEqual(cardsOf(STICKY).length, 1, "one card, not a ghost and a card");
  expectTrue(opacityOf(STICKY) > 0.98, "and it stays whole");
  watch.stop();
  await culledAtRest(state, rest, "after a return that ended as a ghost");
}

/**
 * With motion reduced a deleted sticky is not drawn at any share between nothing and whole: it goes
 * in the frame the board removes it, and an undo brings it back whole.
 */
export async function reducedRemovedGoesAtOnce(): Promise<void> {
  const state = await settledHarness();
  const { watch } = await deleteSticky(state);
  const seen = await watch.fade();
  expectTrue(
    !seen.some((one) => one.opacity > 0.02 && one.opacity < 0.98),
    `no ghost is drawn with motion reduced (opacity: ${words(seen)})`,
  );
  expectEqual(opacityOf(STICKY), 0, "the card is gone");
  await pressKey("z", { ctrlKey: true });
  await waitUntil(() => opacityOf(STICKY) > 0.98, "the undo draws the sticky whole again");
}

/**
 * Deleting a frame fades it and its stickies together, and leaves no card behind.
 */
export async function removedFrameFadesWithMembers(): Promise<void> {
  const state = await settledHarness();
  expectTrue(opacityOf("sticky-one") > 0.98, "the stickies are drawn whole first");
  state.select(["frame-sprint"]);
  expectDefined(state.canvas.parentElement ?? undefined, "the board's element").focus();
  await animationFrames(2);
  const watch = new Watch("sticky-one");
  await pressKey("Delete");
  await waitUntil(() => state.block("frame-sprint") === undefined, "the board removes the frame");
  const seen = await watch.fade();
  expectTrue(fades(seen), `the frame's sticky fades with it (opacity: ${words(seen)})`);
  expectTrue(onlyFalls(seen), "and only falls");
  await waitUntil(
    () => ["sticky-one", "sticky-two", "sticky-three"].every((id) => cardsOf(id).length === 0),
    "every member's card is let go",
  );
}

/**
 * Two stickies an agent's batch removes while their frame is fading them out go on from the share
 * they are at: the opacity never rises, and no card is left.
 */
export async function removedWhileFading(): Promise<void> {
  const state = await settledHarness();
  let removed = false;
  const watch = new Watch("sticky-one", (opacity) => {
    if (removed || opacity <= 0.02 || opacity >= 0.98) return;
    removed = true;
    // In the very frame the fade is seen half way, before the card is drawn again.
    state.remote([
      { command: "board.block.remove", input: { id: "sticky-one" } },
      { command: "board.block.remove", input: { id: "sticky-two" } },
    ]);
  });
  await hideSprint(state);
  const seen = await watch.fade();
  expectTrue(removed, `the batch came while the fade was half way (opacity: ${words(seen)})`);
  expectTrue(onlyFalls(seen), `the fade goes on, never back up (opacity: ${words(seen)})`);
  await waitUntil(() => cardsOf("sticky-one").length === 0, "the card is let go");
  expectEqual(state.block("sticky-one"), undefined, "the sticky stays removed");
}

/**
 * Turning the sticky into another kind keeps the block: it is not removed, so nothing fades.
 */
export async function convertedDoesNotFade(): Promise<void> {
  const state = await settledHarness();
  expectTrue(opacityOf(STICKY) > 0.98, "drawn whole first");
  state.run("board.block.convert", { ids: [STICKY], kind: "textBlock" });
  for (let frame = 0; frame < 12; frame++) {
    expectTrue(state.block(STICKY) !== undefined, "the block is still on the board");
    expectTrue(
      cardsOf(STICKY).length === 0 || opacityOf(STICKY) > 0.98,
      `no fade as a removal (opacity ${opacityOf(STICKY)})`,
    );
    await animationFrames(1);
  }
  expectEqual(state.block(STICKY)?.kind, "textBlock", "it is the other kind");
}

/**
 * A board that loads again while a block fades lets the picture go at once.
 */
export async function reloadMidFadeLetsGo(): Promise<void> {
  const state = await settledHarness();
  const { watch } = await deleteSticky(state);
  state.reload();
  await waitUntil(() => cardsOf(STICKY).length === 0, "the card is let go with the load");
  await animationFrames(2);
  expectEqual(cardsOf(STICKY).length, 0, "and none comes back");
  await watch.fade(200);
  await culledAtRest(state, null, "after a load let the fades go");
}

/**
 * Someone else removes the sticky while it is being edited: the edit ends and no card is left.
 */
export async function removedWhileEditing(): Promise<void> {
  const state = await settledHarness();
  const at = expectDefined(state.blockOnScreen(STICKY), "the sticky is on screen");
  await doubleClickOnCanvas(state.canvas, at);
  await waitUntil(() => state.edit().block === STICKY, "the sticky is being edited");
  expectTrue(
    state.remote([{ command: "board.block.remove", input: { id: STICKY } }]),
    "the removal is taken",
  );
  await waitUntil(() => state.edit().block !== STICKY, "the edit ends");
  await waitUntil(() => cardsOf(STICKY).length === 0, "the card is let go after the fade");
  expectEqual(state.block(STICKY), undefined, "the sticky stays removed");
}
