/// <reference lib="dom" />
/**
 * @module
 * The shared block states of K9 and the level of detail swap of #1838, played on the real board for
 * any kind by the id of its block (#1741, #1838): locked in place (no handles, no editor), held by an
 * agent (the card draws no edge of its own, the overlay the holder's), far out (a tile the board
 * draws, no kit card), at 25% (the board draws it, no kit card), and either side of the swap at 35%,
 * where the board's drawing at 34% and the kit's card at 36% are each on screen, so crossing it moves
 * nothing a person can point at. A kind's story names its board and its block and nothing else.
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { openBar as openFindBar, typeQuery as findFor } from "./findPlays.ts";
import { animationFrames, hoverOnCanvas, pressKey } from "./gestures.ts";
import { keyOnFocus } from "./railPlays.ts";

/**
 * The block `id` locked in place has no handles and opens no editor on Enter, and unlocks again by
 * the same command it was locked by.
 */
export async function lockedKindHasNoHandles(id: string): Promise<void> {
  const state = await settledHarness();
  state.select([id]);
  await animationFrames(4);
  expectTrue((state.overlay()?.handles.length ?? 0) > 0, `handles on ${id} while it is free`);
  state.run("board.block.lock", { ids: [id] });
  await waitUntil(() => state.block(id)?.locked === true, `${id} locked`);
  await animationFrames(4);
  expectEqual(state.overlay()?.handles.length, 0, `no handles on the locked ${id}`);
  await pressKey("Enter");
  await animationFrames(4);
  expectEqual(state.edit().block, null, `no editor on the locked ${id}`);
  state.run("board.block.unlock", { ids: [id] });
  await waitUntil(() => state.block(id)?.locked === false, `${id} unlocked`);
}

/**
 * An agent holds the block `id`: its card draws no editing edge of its own, and the hold ends with
 * the agent.
 */
export async function heldKindDrawsNoEdge(id: string): Promise<void> {
  const state = await settledHarness();
  state.lockBy(id, "Agent 1", "agent");
  await animationFrames(4);
  const card = document.querySelector(`[data-block="${CSS.escape(id)}"]`);
  expectTrue(
    card === null || card.querySelector('[data-editing="true"]') === null,
    `the card of ${id} draws no editing edge, the overlay draws the holder's outline`,
  );
  state.lockBy(null);
}

/**
 * Block `id` is drawn by the board at this zoom, not by the kit: no kit card is mounted and, for a
 * kind that fills its box (every kind but a frame, which holds others and draws its outline), the
 * pixel at its middle is painted.
 */
export async function kindDrawnByTheBoard(id: string, fills = true): Promise<void> {
  const state = await settledHarness();
  await animationFrames(4);
  expectTrue(!state.kitCardsDrawn(), "the board draws the blocks, not the kit's cards");
  const middle = expectDefined(state.blockOnScreen(id), `${id} on screen`);
  if (fills) expectTrue(state.drawnColorAt(middle)[3] > 0, `${id} painted at its middle`);
}

/**
 * Block `id` at 34% or 36%, just under or just over the swap: at 34% the board draws it and no kit
 * card is mounted, at 36% the kit's card is (`kit`); in both its middle is on screen where its
 * block is, so the swap changes what draws it and nothing a person points at.
 */
export async function kindAtTheSwap(id: string, kit: boolean): Promise<void> {
  const state = await settledHarness();
  await animationFrames(4);
  expectEqual(state.kitCardsDrawn(), kit, `whether the kit's card draws ${id} at this zoom`);
  expectTrue(state.blockOnScreen(id) !== undefined, `${id} on screen`);
  if (kit) {
    expectTrue(
      document.querySelector(`[data-block="${CSS.escape(id)}"]`) !== null,
      `the kit's card of ${id}`,
    );
  }
}

/**
 * What a block's header is on screen, measured: its pill's height and radius, its type size and its
 * icon's width, or null when the block shows no header at this zoom.
 */
function headerAnatomy(id: string): readonly number[] | null {
  const pill = document.querySelector<HTMLElement>(
    `[data-name-of="${CSS.escape(id)}"][data-block-header="true"]`,
  );
  if (pill === null) return null;
  const style = getComputedStyle(pill);
  const icon = pill.querySelector("svg");
  return [
    pill.getBoundingClientRect().height,
    parseFloat(style.borderTopLeftRadius),
    parseFloat(style.fontSize),
    icon === null ? 0 : icon.getBoundingClientRect().width,
  ];
}

/**
 * The pair either side of the 35% swap, measured (#1838, rule C10): the block `id`'s header drawn at
 * 34% and again at 36%, with the same board point under the camera's middle, has the same height,
 * radius, type size and icon within one pixel, and a block with no header shows none at either. It
 * is the measurement of two renders of one story, not a screenshot comparison.
 */
export async function pairHoldsWithinAPixel(id: string): Promise<void> {
  const state = await settledHarness();
  const camera = state.camera();
  state.setCamera({ ...camera, zoom: 0.34 });
  await animationFrames(6);
  const under = headerAnatomy(id);
  state.setCamera({ ...camera, zoom: 0.36 });
  await animationFrames(6);
  const over = headerAnatomy(id);
  expectEqual(under === null, over === null, `${id} shows a header at both zooms or at neither`);
  if (under === null || over === null) return;
  under.forEach((measure, at) => {
    const other = over[at] ?? Number.NaN;
    expectTrue(
      Math.abs(measure - other) <= 1,
      `${id}'s header anatomy ${at} is ${measure} at 34% and ${other} at 36%`,
    );
  });
}

/**
 * Closes the find bar with Escape, as a person does.
 */
async function closeFindBar(): Promise<void> {
  await keyOnFocus("Escape");
  await waitUntil(() => document.querySelector("[data-find-bar]") === null, "the bar closed");
}

/**
 * A person holds the block `id`: the overlay outlines it in the holder's color with a name pill
 * that is not an agent's (K9, "Held by a person"), over the block's own box, and the hold ends
 * when the person lets go.
 */
export async function heldByAPersonNamesTheHolder(id: string): Promise<void> {
  const state = await settledHarness();
  const block = expectDefined(state.block(id), `${id} on the board`);
  state.lockBy(id, "Dana", "person");
  await animationFrames(4);
  const lock = (state.overlay()?.locks ?? []).find((held) => held.name === "Dana");
  expectTrue(lock !== undefined, `${id}: the overlay draws the holder's outline and name`);
  expectTrue(lock?.agent !== true, `${id}: a person holds it, not an agent`);
  expectTrue(
    Math.abs((lock?.rect.x ?? Number.NaN) - block.x) <= 1 &&
      Math.abs((lock?.rect.y ?? Number.NaN) - block.y) <= 1,
    `${id}: the outline is on the block's own box`,
  );
  state.lockBy(null);
  await animationFrames(4);
  expectEqual(
    (state.overlay()?.locks ?? []).length,
    0,
    `${id}: the outline goes when the holder lets go`,
  );
}

/**
 * A word the block `id` holds, found from the bar: the matching block is ringed on the canvas over
 * its own box (K9, "Search match"), and the ring goes with the bar.
 */
export async function foundKindRingsItsBlock(id: string): Promise<void> {
  const state = await settledHarness();
  const block = expectDefined(state.block(id), `${id} on the board`);
  const word = `${block.title} ${block.text}`.split(/\s+/).find((part) => part.length >= 3);
  const query = expectDefined(word, `${id} holds a word to find`);
  await openFindBar();
  await findFor(query);
  await animationFrames(2);
  const ring = (state.overlay()?.found ?? []).find((found) =>
    found.rect.x <= block.x + block.w && found.rect.x + found.rect.w >= block.x &&
    found.rect.y <= block.y + block.h && found.rect.y + found.rect.h >= block.y
  );
  expectTrue(ring !== undefined, `${id}: the match is ringed on the canvas`);
  expectTrue(
    (ring?.rect.w ?? Number.NaN) <= block.w + 16 && (ring?.rect.h ?? Number.NaN) <= block.h + 16,
    `${id}: the ring is the block's own box, not a larger one`,
  );
  await closeFindBar();
  await animationFrames(2);
  expectEqual((state.overlay()?.found ?? []).length, 0, `${id}: the ring goes with the bar`);
}

/**
 * A pointer over the block `id` outlines it (K9, "Hover"): the board draws the hover line over the
 * block's own box, and the line goes when the pointer leaves for the empty board.
 */
export async function hoveredKindOutlinesItself(id: string): Promise<void> {
  const state = await settledHarness();
  const block = expectDefined(state.block(id), `${id} on the board`);
  const at = expectDefined(state.blockOnScreen(id), `${id} on screen`);
  await hoverOnCanvas(state.canvas, at);
  await animationFrames(4);
  const hover = state.overlay()?.hover ?? null;
  expectTrue(hover !== null, `${id}: the block under the pointer is outlined`);
  expectTrue(
    (hover?.rect.x ?? Number.NaN) <= block.x + block.w &&
      (hover?.rect.x ?? Number.NaN) + (hover?.rect.w ?? Number.NaN) >= block.x &&
      (hover?.rect.y ?? Number.NaN) <= block.y + block.h &&
      (hover?.rect.y ?? Number.NaN) + (hover?.rect.h ?? Number.NaN) >= block.y,
    `${id}: the hover line is on the block's own box`,
  );
  const empty = expectDefined(state.emptyPoint(), "a point on the empty board");
  await hoverOnCanvas(state.canvas, empty);
  // The line fades out over `duration-fast` rather than going at once.
  await waitUntil(
    () => (state.overlay()?.hover?.alpha ?? 0) < 0.01,
    `${id}: the line goes with the pointer`,
  );
}

/**
 * The first two blocks of `kind` selected together (K9, "Several selected"): each keeps its own
 * line and one box rounds them both.
 */
export async function severalOfAKindShareOneBox(kind: string): Promise<void> {
  const state = await settledHarness();
  const ids = state.blocks().filter((block) => block.kind === kind).slice(0, 2).map((block) =>
    block.id
  );
  expectEqual(ids.length, 2, `two ${kind} blocks on the board`);
  state.select(ids);
  await animationFrames(4);
  const overlay = state.overlay();
  expectEqual(overlay?.outlines.length, 2, `a line for each of the two ${kind} blocks`);
  expectTrue((overlay?.box ?? null) !== null, `one box rounds the two ${kind} blocks`);
  expectTrue((overlay?.handles.length ?? 0) > 0, `handles on the box of the two ${kind} blocks`);
}
