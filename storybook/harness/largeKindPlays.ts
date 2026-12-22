/**
 * @module
 * The play of a largest board whose kind has no card to press (#1819): a frame's inside is the
 * board's, so the pan, zoom and drag plays that take a card have none to take. The board settles with
 * its 10,000 blocks of the kind on it, which the performance probe then pans and zooms.
 */
import { BAR_TEXT_SIZE, type Camera, STEP_DOWN } from "@notorious/canvas";
import type { HarnessState } from "./harnessState.ts";
import { expectDefined, expectEqual, expectTrue, StoryCheckError } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, waitForSteadyCamera } from "./gestures.ts";
import { ALPHA_KIND_COUNT } from "./alphaBoardFixtures.ts";
import { MAX_GENERATED_BLOCKS } from "./fixtures/baseBoards.ts";
import { alphaGroupKind } from "./largeKindFixtures.ts";

/**
 * How much further out than its fit a board is left to be clear of the band where a card's text form depends
 * on its history: 4 pixels of text down to 3.6 (levelOfDetail.ts), which the 100 comment board's fit sits in.
 */
const TEXT_BAND_CLEARANCE = 0.9;

/**
 * `camera` zoomed by `factor` about the middle of a canvas `width` by `height`: the board point under the
 * middle stays under it.
 */
export function zoomedAboutMiddle(
  camera: Camera,
  width: number,
  height: number,
  factor: number,
): Camera {
  const zoom = camera.zoom * factor;
  return {
    x: camera.x + width / 2 / camera.zoom - width / 2 / zoom,
    y: camera.y + height / 2 / camera.zoom - height / 2 / zoom,
    zoom,
  };
}

/**
 * Settles the board and checks every one of its blocks is a `kind`, all 10,000 of them.
 */
export async function largeBoardOfKind(kind: string): Promise<void> {
  const state = await settledHarness();
  const blocks = state.blocks();
  expectEqual(blocks.length, MAX_GENERATED_BLOCKS, "10,000 blocks");
  expectEqual(blocks.every((block) => block.kind === kind), true, `every block a ${kind}`);
}

/**
 * Settles the alpha board and checks it holds 10,000 blocks and every kind of the alpha on it, and
 * that every group's members are held by a group (#1819).
 */
export async function largeBoardOfAlpha(): Promise<void> {
  const state = await settledHarness();
  const blocks = state.blocks();
  expectEqual(blocks.length, MAX_GENERATED_BLOCKS, "10,000 blocks");
  const kinds = new Set(blocks.map((block) => block.kind));
  // The cycle's nine kinds and the groups; the unit test of the board names each one.
  expectEqual(kinds.size, ALPHA_KIND_COUNT, "every kind of the alpha on the board");
  // A block that is held is held by a group of the board.
  const groupKind = alphaGroupKind();
  const groups = new Set(
    blocks.filter((block) => block.kind === groupKind).map((block) => block.id),
  );
  expectEqual(groups.size > 0, true, "a group on the board");
  expectEqual(
    blocks.every((block) => block.parent === null || groups.has(block.parent)),
    true,
    "every held block held by a group",
  );
}

/**
 * Settles a board of groups of five and checks it holds 10,000 blocks, every one a group or a
 * member of one.
 */
export async function largeBoardOfGroups(kind: string): Promise<void> {
  const state = await settledHarness();
  const blocks = state.blocks();
  expectEqual(blocks.length, MAX_GENERATED_BLOCKS, "10,000 blocks");
  const groups = new Set(blocks.filter((block) => block.kind === kind).map((block) => block.id));
  expectEqual(groups.size, Math.ceil(MAX_GENERATED_BLOCKS / 6), "a group for every five");
  const held = blocks.filter((block) => block.kind !== kind);
  expectEqual(
    held.every((block) => block.parent !== null && groups.has(block.parent)),
    true,
    "every other block held by a group",
  );
}

/**
 * Settles the board of one group of 5,000 members and checks it: one group, holding every other
 * block, 5,001 blocks in all, the group being the block kind `kind` names (#1822).
 */
export async function oneGroupOfFiveThousand(kind: string): Promise<void> {
  const state = await settledHarness();
  const blocks = state.blocks();
  expectEqual(blocks.length, 5_001, "a group and 5,000 members");
  const groups = blocks.filter((block) => block.kind === kind);
  expectEqual(groups.length, 1, "one group");
  const held = blocks.filter((block) => block.parent === groups[0]?.id);
  expectEqual(held.length, 5_000, "5,000 members held by the group");
}

/**
 * Settles a board of mind maps and checks it holds 10,000 nodes of `kind` and a line to each of
 * them but the 100 roots.
 */
export async function largeBoardOfMaps(kind: string): Promise<void> {
  await largeBoardOfKind(kind);
  const state = await settledHarness();
  expectEqual(state.connectors().length, MAX_GENERATED_BLOCKS - 100, "a line to every branch");
}

/**
 * How long the count of mounted pins may stand still while more are to come, in milliseconds. The
 * layer mounts a few pins a frame, so the time a board of thousands takes is the machine's; a count
 * that has not moved for this long is stuck.
 */
const PINS_STALL_MS = 10_000;

/**
 * Waits until the page holds `count` comment pins: the layer mounts a board's pins a few at a time
 * (`usePinsMounted`, #2983), so a board of thousands is whole some frames after it is settled, and
 * on a machine that draws in software a good many frames. It waits while the count grows and fails
 * naming how many are mounted when it stops growing for PINS_STALL_MS.
 */
async function waitForPins(count: number): Promise<void> {
  let last = -1;
  let moved = performance.now();
  for (;;) {
    const mounted = document.querySelectorAll("[data-comment-pin]").length;
    if (mounted === count) return;
    if (mounted !== last) {
      last = mounted;
      moved = performance.now();
    }
    if (performance.now() - moved > PINS_STALL_MS) {
      throw new StoryCheckError(
        `expected ${count} comment pins mounted, with one more within ${PINS_STALL_MS} ms, ` +
          `but ${mounted} are`,
      );
    }
    await animationFrames(1);
  }
}

/**
 * Whether text `size` pixels high on screen is in the band where its form (glyphs or bars) depends on how the
 * zoom got there: from STEP_DOWN of BAR_TEXT_SIZE up to it (levelOfDetail.ts). Below it a card draws bars and
 * from it up glyphs, on every run.
 */
export function inTextBand(size: number): boolean {
  return size >= BAR_TEXT_SIZE * STEP_DOWN && size < BAR_TEXT_SIZE;
}

/**
 * The text sizes on screen, in pixels, of the blocks the scene has drawn a sprite for.
 */
function textSizesOnScreen(state: HarnessState): number[] {
  return state
    .blocks()
    .map((block) => state.scene().textSizeOnScreen(block.id))
    .filter((size): size is number => size !== undefined);
}

/**
 * Zooms the board out about its middle, `TEXT_BAND_CLEARANCE` at a time, until no card's text is in the band
 * where its form depends on the zoom's history (`inTextBand`): where the fit leaves a card there, the picture
 * shows whichever form the history left. Fails when ten steps do not clear it. The text of the notes then
 * is under 3.6 pixels (bars) and a sticky's, fitted to its card, is glyphs.
 */
async function leaveTheTextBand(state: HarnessState): Promise<void> {
  const { clientWidth: width, clientHeight: height } = state.canvas;
  for (let step = 0; step < 10; step += 1) {
    state.setCamera(zoomedAboutMiddle(state.camera(), width, height, TEXT_BAND_CLEARANCE));
    await waitForSteadyCamera(() => state.camera());
    const sizes = textSizesOnScreen(state);
    expectTrue(sizes.length > 0, "the cards in view have a text size");
    if (!sizes.some(inTextBand)) return;
  }
  throw new StoryCheckError(
    "expected no card's text in the glyph and bars band after ten steps out",
  );
}

/**
 * Settles a board with a comment pin on every block, `count` of them (10,000 for the largest board,
 * fewer for the boards the pin layer is read at beside it), and checks the pins are on the page: one
 * for each block, shown or hidden by where it is. With `clearOfTheTextBand` the board ends 10 percent
 * further out than its fit, for a board whose fit lands in the band where a card's text is drawn as glyphs
 * or as bars by how it was drawn before (levelOfDetail.ts, BAR_TEXT_SIZE down to STEP_DOWN of it): there the
 * picture shows whichever the zoom's history left, and past the band each card draws the same form on every run (the notes bars, the stickies glyphs).
 */
export async function largeBoardOfPins(
  count = MAX_GENERATED_BLOCKS,
  clearOfTheTextBand = false,
): Promise<void> {
  const state = await settledHarness();
  expectEqual(state.blocks().length, count, `${count} blocks`);
  await waitForPins(count);
  const pins = document.querySelectorAll("[data-comment-pin]").length;
  expectEqual(pins, count, "a pin for every block");
  // The wheel over a pin zooms the board, as over the canvas: with the pins far out covering the
  // board, a wheel that stopped at a pin's button would leave the camera where it was.
  const pin = expectDefined(
    document.querySelector<HTMLElement>("[data-comment-pin]:not([hidden]) button") ?? undefined,
    "a pin on screen",
  );
  const before = state.camera().zoom;
  const box = pin.getBoundingClientRect();
  pin.dispatchEvent(
    new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      deltaY: -120,
      clientX: box.left + box.width / 2,
      clientY: box.top + box.height / 2,
    }),
  );
  await waitUntil(() => state.camera().zoom !== before, "the board zoomed under the pin");
  // The board is fitted again, so the story's picture is the same on every run.
  await waitForSteadyCamera(() => state.camera());
  state.fitBoard();
  await waitForSteadyCamera(() => state.camera());
  if (clearOfTheTextBand) await leaveTheTextBand(state);
}

/**
 * Settles a board with a comment on each of its `count` blocks, fitted so every pin is in view, and
 * checks what the person is told and what stays reachable (#2926): the note and its status region are
 * on the page, some pins are drawn and fewer than the board holds, the board holds every one, and a
 * pin that stands for others carries their number. Zooming in until fewer are in view draws every
 * pin there is in view and takes the note away.
 */
export async function crowdedBoardOfPins(count: number): Promise<void> {
  const state = await settledHarness();
  expectEqual(state.blocks().length, count, `${count} blocks`);
  await waitForPins(count);
  state.fitBoard();
  await waitForSteadyCamera(() => state.camera());
  await waitUntil(
    () => document.querySelector("[data-comment-thinned]") !== null,
    "the note that says pins are grouped",
  );
  const status = expectDefined(
    document.querySelector("[data-comment-status]") ?? undefined,
    "the status region",
  );
  expectEqual(status.getAttribute("role"), "status", "the region is a status");
  expectEqual((status.textContent ?? "") !== "", true, "the status says it");
  const held = document.querySelectorAll("[data-comment-pin]").length;
  const drawn = document.querySelectorAll("[data-comment-pin]:not([hidden])").length;
  expectEqual(held, count, "a pin for every block");
  expectEqual(drawn > 0 && drawn < count, true, `some pins grouped: ${drawn} of ${count} drawn`);
  const standing = document.querySelectorAll(
    "[data-comment-pin]:not([hidden]) [data-comment-stands][aria-description]",
  );
  expectEqual(standing.length > 0, true, "a drawn pin says it stands for others");
  // Zoomed in until a few are in view, every one of them is drawn and the note goes.
  const fitted = state.camera();
  state.setCamera({ ...fitted, zoom: fitted.zoom * 12 });
  await waitUntil(
    () => document.querySelector("[data-comment-thinned]:not([data-leaving])") === null,
    "the note went when pins were drawn one by one",
  );
  expectEqual(
    document.querySelectorAll("[data-comment-pin]:not([hidden]) [data-comment-stands]").length,
    0,
    "no pin stands for another at that zoom",
  );
  // The board is fitted again, so the story's picture is the crowded board and its note, as it is on every run.
  state.fitBoard();
  await waitForSteadyCamera(() => state.camera());
  await waitUntil(
    () => document.querySelector("[data-comment-thinned]:not([data-leaving])") !== null,
    "the note came back with the pins grouped",
  );
  // The picture is taken from here: an empty board would pass as a baseline for ever, so it must show pins.
  const left = document.querySelectorAll("[data-comment-pin]:not([hidden])").length;
  expectEqual(
    left > 0 && left < count,
    true,
    `the fitted board shows grouped pins: ${left} of ${count}`,
  );
}

/**
 * The longest a board of pictures is waited for in all, in milliseconds, kept under a story's own
 * timeout (`STORY_TIMEOUT_MS`) so a board that keeps reading very slowly ends with this reason.
 */
const PICTURES_CEILING_MS = 200_000;

/**
 * How many frames the count of pictures read must stand still before the board is taken to be done,
 * for a board whose pictures cannot all be read (a picture that fails stays failed). It counts frames
 * and not milliseconds on purpose: a machine that draws a frame in a second (a hosted runner drawing
 * 10,000 diagrams in software) takes as long to stand still as it takes to read, and an earlier limit in
 * milliseconds ended such a run as stuck while it was only slow. A board that is never done ends at
 * PICTURES_CEILING_MS.
 */
const STILL_FRAMES = 90;

/**
 * Settles a board of pictures and waits until the scene has read every one (or the count stands
 * still for a second and a half), then until the last has finished fading in (150 ms, so 30 frames
 * is more than enough), so the board is the same picture on every run.
 */
export async function largeBoardOfPictures(kind: string): Promise<void> {
  await largeBoardOfKind(kind);
  const state = await settledHarness();
  const started = performance.now();
  let last = -1;
  let still = 0;
  // Each frame: count the pictures read, then stop when done or too long.
  for (;;) {
    const blocks = state.blocks();
    const ready = blocks.filter((block) => block.picture?.state === "ready").length;
    still = ready === last ? still + 1 : 0;
    last = ready;
    if (ready === blocks.length || still >= STILL_FRAMES) break;
    if (performance.now() - started > PICTURES_CEILING_MS) {
      throw new StoryCheckError(`expected the pictures read within ${PICTURES_CEILING_MS} ms`);
    }
    await animationFrames(1);
  }
  await animationFrames(30);
}
