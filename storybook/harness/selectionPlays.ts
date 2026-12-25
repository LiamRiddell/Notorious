/// <reference lib="dom" />
/**
 * @module
 * Play steps for how the selection and the hover are drawn (#93, #99): a line in the selection
 * blue on a selected block's own edge with round handles centered on it, one box around two or
 * more, nothing while blocks move and only the box line while they are resized, no handles on a
 * block too small on screen, the hover outline, and the colors read from the page itself: the
 * overlay canvas's pixels, a frame name's computed color, the edited card's border and the
 * active tool, each the selection token and never the signal orange; and the selection tokens
 * themselves, the kit's values in the theme shown (#1176).
 */
import { contrastRatio } from "@notorious/common";
import {
  cssColorToNumber,
  drawingOf,
  handleCenter,
  handlesFor,
  type Point,
  readLineTokens,
  type Rect,
  rulesOf,
  type ScenePeer,
} from "@notorious/canvas";
import { blockDefinition } from "@notorious/model/blocks";
import { color, LINE_TOKENS, SIZE_TOKENS } from "@notorious/ui";
import { expectDefined, expectSameList, expectTrue, StoryCheckError } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, pressOn, waitForList, waitUntil } from "./editSteps.ts";
import {
  animationFrames,
  clickOnCanvas,
  doubleClickOnCanvas,
  dragOnCanvas,
  hoverOnCanvas,
  pressKey,
} from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { frameNamePoint, pressPointOf } from "./pressPoints.ts";

/**
 * A color as three channels from 0 to 255.
 */
export type Channels = readonly [number, number, number];

/**
 * The channels of a 0xRRGGBB number.
 */
export function channelsOf(value: number): Channels {
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/**
 * The channels of a design token on the page's root, as the scene reads it.
 */
export function tokenChannels(token: string): Channels {
  const text = getComputedStyle(document.documentElement).getPropertyValue(
    token,
  );
  return channelsOf(
    expectDefined(cssColorToNumber(text), `the color of ${token}`),
  );
}

/**
 * The channels of a computed CSS color (`rgb(r, g, b)` or `rgba(...)`).
 */
function computedChannels(color: string, what: string): Channels {
  return channelsOf(
    expectDefined(cssColorToNumber(color), `${what} as a color, not ${color}`),
  );
}

/**
 * Whether two colors are the same within two steps a channel.
 */
export function sameColor(one: Channels, other: Channels): boolean {
  return one.every((channel, at) => Math.abs(channel - (other[at] ?? -99)) <= 2);
}

/**
 * Checks `color` is the selection token and not the signal orange. The kit's `ring` is not
 * refused: since kit 14 it is an alias of `selection`, so focus and selection read the same
 * (ADR-0067), and a line in the selection blue is also the ring's color.
 */
function expectSelectionBlue(color: Channels, what: string): void {
  const blue = tokenChannels("--selection");
  expectTrue(
    sameColor(color, blue),
    `${what} to be --selection ${blue}, not ${color}`,
  );
  expectTrue(
    !sameColor(color, tokenChannels("--signal")),
    `${what} not to be --signal`,
  );
}

/**
 * Waits until the overlay's fades have landed (#1724): the selection, the hover line and the
 * guides drawn whole, so a pixel read after a click or a hover reads the color, not a fade.
 * Half a second at most; a fade still running then fails the pixel check that follows.
 */
export async function overlaySettled(state: HarnessState): Promise<void> {
  const whole = (alpha: number | undefined) => alpha === undefined || alpha >= 1;
  for (let wait = 0; wait < 30; wait++) {
    const frame = state.overlay();
    if (frame === null) return;
    const shown = whole(frame.selectionAlpha) && whole(frame.hover?.alpha) &&
      whole(frame.guideAlpha) && (frame.handle?.growth ?? 1) >= 1;
    if (shown) return;
    await animationFrames(1);
  }
}

/**
 * The overlay's own 2D canvas over the board.
 */
function overlayCanvas(state: HarnessState): HTMLCanvasElement {
  const canvas = state.canvas.parentElement?.querySelector(
    "canvas[data-layer='overlay']",
  );
  if (!(canvas instanceof HTMLCanvasElement)) {
    throw new StoryCheckError("the board has no overlay canvas");
  }
  return canvas;
}

/**
 * The overlay's pixel under a point of the board on screen, in CSS pixels, at any pixel ratio.
 */
export function overlayPixel(
  state: HarnessState,
  at: Point,
): readonly [number, number, number, number] {
  const canvas = overlayCanvas(state);
  const ratio = canvas.width / Math.max(1, canvas.clientWidth);
  const context = expectDefined(
    canvas.getContext("2d") ?? undefined,
    "the overlay's 2D context",
  );
  const data = context.getImageData(
    Math.floor(at.x * ratio),
    Math.floor(at.y * ratio),
    1,
    1,
  ).data;
  return [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0, data[3] ?? 0];
}

/**
 * Checks the overlay draws a line on a block's own left edge, a quarter of the way down (clear
 * of a side handle): the edge pixel is the selection blue and opaque, the pixel outside it is
 * clear, so the line is one pixel on the edge with no gap, and the pixel inside it is the
 * canvas's own color for a hover, the halo that keeps it visible over a blue fill (ADR-0055), and
 * clear for a selection, whose line sits at its kind's offset with no inner line (ADR-0418).
 */
async function expectLineOnLeftEdge(
  state: HarnessState,
  id: string,
  line: { readonly offset: number; readonly halo: boolean } = { offset: 0, halo: true },
): Promise<void> {
  await overlaySettled(state);
  const bounds = expectDefined(
    state.blockBounds(id),
    `${id}'s bounds on screen`,
  );
  // The line's pixel, on the edge or its kind's offset outside it, is the opaque selection blue.
  const edge = Math.round(bounds.x) - line.offset + 0.5;
  const y = Math.round(bounds.y + bounds.h / 4) + 0.5;
  const [red, green, blue, alpha] = overlayPixel(state, { x: edge, y });
  expectTrue(
    alpha > 240,
    `the line on ${id}'s edge to be opaque, not ${alpha}`,
  );
  expectSelectionBlue([red, green, blue], `the line on ${id}'s edge`);
  // The pixel outside is clear, so the line is one pixel wide.
  const outside = overlayPixel(state, { x: edge - 1, y })[3];
  expectTrue(
    outside < 16,
    `the pixel outside ${id}'s edge line to be clear, not ${outside}`,
  );
  expectInside(state, id, { x: edge + 1, y }, line.halo);
}

/**
 * The pixel just inside a line: the hover's halo, opaque and in the canvas's own color, or, for
 * a selection, nothing, since a selection has no inner line (ADR-0418).
 */
function expectInside(state: HarnessState, id: string, at: Point, halo: boolean): void {
  const [haloRed, haloGreen, haloBlue, haloAlpha] = overlayPixel(state, at);
  if (!halo) {
    expectTrue(
      haloAlpha < 16,
      `no inner line inside ${id}'s selection line, not ${haloAlpha}`,
    );
    return;
  }
  expectTrue(
    haloAlpha > 240,
    `the halo inside ${id}'s edge line to be opaque, not ${haloAlpha}`,
  );
  const canvas = tokenChannels("--canvas");
  expectTrue(
    sameColor([haloRed, haloGreen, haloBlue], canvas),
    `the halo inside ${id}'s edge line to be --canvas ${canvas}`,
  );
}

/**
 * Where block `id`'s selection line sits, as the overlay last drew it: its kind's offset outside
 * its edge in screen pixels (`selection-offset-outset` for an outset kind, 0 for a card), with
 * no inner line (ADR-0418).
 */
function selectionLineOf(
  state: HarnessState,
  id: string,
): { readonly offset: number; readonly halo: boolean } {
  const board = boundsOnBoard(state, id);
  const outlined = (state.overlay()?.outlines ?? []).find((rect) =>
    Math.abs(rect.x - board.x) < 1 && Math.abs(rect.y - board.y) < 1
  );
  const outset = Number.parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue(
      "--selection-offset-outset",
    ),
  );
  return {
    offset: outlined?.outset === true && Number.isFinite(outset) ? outset : 0,
    halo: false,
  };
}

/**
 * A block's rectangle on the board as the overlay outlines it.
 */
function boundsOnBoard(state: HarnessState, id: string): Rect {
  const screen = expectDefined(
    state.blockBounds(id),
    `${id}'s bounds on screen`,
  );
  const camera = state.camera();
  return {
    x: camera.x + screen.x / camera.zoom,
    y: camera.y + screen.y / camera.zoom,
    w: screen.w / camera.zoom,
    h: screen.h / camera.zoom,
  };
}

/**
 * The handles the scene should show for one block selected alone: those its kind's rule offers,
 * its corners alone where the kind says so (rule R1). The blocks the plays select are large on
 * screen, so every one of them has room.
 */
function expectedHandles(state: HarnessState, id: string): string[] {
  const block = expectDefined(state.block(id), `the block ${id}`);
  const rules = rulesOf(blockDefinition(block.kind), drawingOf(block.kind));
  return [...handlesFor(rules.resize, rules.cornersOnly === true)].sort();
}

/**
 * The names of the handles the overlay drew last, sorted.
 */
function drawnHandles(state: HarnessState): string[] {
  return (state.overlay()?.handles ?? []).map((handle) => handle.handle).sort();
}

/**
 * The middle of a block on the canvas.
 */
function middleOf(state: HarnessState, id: string): Point {
  return expectDefined(state.blockOnScreen(id), `${id} on screen`);
}

/**
 * Selects a block alone with a click on its middle, or on its name for a frame (the inside of a
 * frame is the board's, S1).
 */
async function selectAlone(state: HarnessState, id: string): Promise<void> {
  await clickOnCanvas(state.canvas, pressPointOf(state, id));
  await waitForList(
    () => state.selection(),
    [id],
    `the selection after clicking ${id}`,
  );
}

/**
 * One block selected (#99): a one pixel line in the selection blue on its edge, no box, and its
 * kind's handles as white circles centered on the line.
 */
export async function oneBlockDrawnOnItsEdge(id: string): Promise<void> {
  const state = await settledHarness();
  await selectAlone(state, id);
  const overlay = expectDefined(
    state.overlay() ?? undefined,
    "the overlay's last frame",
  );
  expectSameList(
    [overlay.outlines.length, overlay.box === null],
    [1, true],
    `${id} alone`,
  );
  expectSameList(
    drawnHandles(state),
    expectedHandles(state, id),
    `${id}'s handles`,
  );
  await expectLineOnLeftEdge(state, id, selectionLineOf(state, id));
  // Each handle's center is white: a circle, not a line, sits there.
  for (const handle of overlay.handles) {
    const [red, green, blue, alpha] = overlayPixel(
      state,
      handleCenter(state.camera(), handle),
    );
    expectTrue(
      alpha > 200 && red > 200 && green > 200 && blue > 200,
      `the ${handle.handle} handle of ${id} to be white at its center`,
    );
  }
}

/**
 * Two or more selected (#99): a line on each and one box around them with its corners only, as
 * a group scales in proportion from its corners (ADR-0023).
 */
export async function manyBlocksDrawnWithOneBox(
  ids: readonly string[],
  options: { readonly keepSelected?: boolean } = {},
): Promise<void> {
  // Select the first block with a click, then add each of the others with Shift held.
  const state = await settledHarness();
  const [first, ...rest] = ids;
  await selectAlone(state, expectDefined(first, "a first block"));
  for (const id of rest) {
    await clickOnCanvas(state.canvas, pressPointOf(state, id), { shiftKey: true });
  }
  expectSameList(
    [...state.selection()].sort(),
    [...ids].sort(),
    "the selection",
  );
  // The overlay draws a line round each block and one box round them all.
  const overlay = expectDefined(
    state.overlay() ?? undefined,
    "the overlay's last frame",
  );
  expectSameList(
    [overlay.outlines.length, overlay.box !== null],
    [ids.length, true],
    "a line on each and the box",
  );
  expectSameList(
    drawnHandles(state),
    ["ne", "nw", "se", "sw"],
    "the group's handles",
  );
  for (const id of ids) {
    await expectLineOnLeftEdge(state, id, selectionLineOf(state, id));
  }
  // Clear the selection for the next check, unless the story's picture is of this selection.
  if (options.keepSelected !== true) await pressKey("Escape");
}

/**
 * What the selection showed at one step of a drag.
 */
interface DrawnStep {
  readonly outlines: number;
  readonly box: boolean;
  readonly handles: number;
}

/**
 * Drags from `from` by (`dx`, `dy`) with Ctrl held, recording what the selection showed at
 * every step with the button still down.
 */
async function dragRecording(
  state: HarnessState,
  from: Point,
  dx: number,
  dy: number,
): Promise<DrawnStep[]> {
  const steps: DrawnStep[] = [];
  const record = () => {
    const overlay = state.overlay();
    steps.push({
      outlines: overlay?.outlines.length ?? -1,
      box: overlay?.box !== null,
      handles: overlay?.handles.length ?? -1,
    });
  };
  await dragOnCanvas(state.canvas, from, { x: from.x + dx, y: from.y + dy }, {
    ctrlKey: true,
    onStep: record,
  });
  return steps;
}

/**
 * While the selection moves nothing of it is drawn, and it comes back on release; while it is
 * resized by a handle only the box line is drawn (#99).
 */
export async function selectionHiddenMidDrag(
  id: string,
): Promise<{ readonly x: number; readonly y: number; readonly w: number; readonly h: number }> {
  const state = await settledHarness();
  const start = expectDefined(state.block(id), `the block ${id}`);
  const before = { x: start.x, y: start.y, w: start.w, h: start.h };
  await selectAlone(state, id);
  const moving = await dragRecording(state, middleOf(state, id), 60, 40);
  expectTrue(
    moving.every((step) => step.outlines === 0 && !step.box && step.handles === 0),
    `nothing of the selection drawn mid move, not ${JSON.stringify(moving)}`,
  );
  await animationFrames(2);
  const after = expectDefined(
    state.overlay() ?? undefined,
    "the overlay after the move",
  );
  expectTrue(
    after.outlines.length === 1 && after.handles.length > 0,
    "the selection back",
  );
  // A resize from the bottom right corner, or the right side, draws only the box line.
  const handle = expectDefined(
    after.handles.find((point) => point.handle === "se") ??
      after.handles.find((point) => point.handle === "e"),
    `a handle on ${id}`,
  );
  const resizing = await dragRecording(
    state,
    handleCenter(state.camera(), handle),
    30,
    20,
  );
  expectTrue(
    resizing.every((step) => step.outlines === 0 && step.box && step.handles === 0),
    `only the box line mid resize, not ${JSON.stringify(resizing)}`,
  );
  return before;
}

/**
 * Undoes the move and the resize of `selectionHiddenMidDrag`, checks the block is back at the
 * bounds it had before them and still selected, rests the pointer on the empty board and waits for
 * the undo's ring to clear, so a picture taken after it shows the block selected where it was.
 */
export async function undoTheDragAndLetGo(
  id: string,
  before: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
): Promise<void> {
  const state = await settledHarness();
  await pressKey("z", { ctrlKey: true });
  await pressKey("z", { ctrlKey: true });
  await waitUntil(() => {
    const block = state.block(id);
    return block?.x === before.x && block.y === before.y && block.w === before.w &&
      block.h === before.h;
  }, `${id} back at its bounds before the drag`);
  await waitForList(() => state.selection(), [id], "the selection kept after the undo");
  await hoverOnCanvas(state.canvas, { x: 100, y: 100 });
  // An undo rings the block it restored while it flashes; wait for the ring to clear.
  await waitUntil(() => (state.overlay()?.flashes?.length ?? 0) === 0, "the undo ring cleared");
  await animationFrames(2);
}

/**
 * A block 12 pixels across on screen: a drag from it moves it, never resizes it (#99). A kind drawn
 * on its own edge shows no handles at that size; a kind whose selection line sits outside it (a
 * sticky, ADR-0418) shows its corners on that larger line, which is the one the handles measure.
 */
export async function tinyBlockOnlyMoves(id: string): Promise<void> {
  const state = await settledHarness();
  const block = expectDefined(state.block(id), `the block ${id}`);
  // A zoom where the block is 12 pixels across, its middle in the middle of the canvas.
  const zoom = 12 / block.w;
  const middle = { x: block.x + block.w / 2, y: block.y + block.h / 2 };
  const { clientWidth, clientHeight } = state.canvas;
  state.setCamera({
    x: middle.x - clientWidth / 2 / zoom,
    y: middle.y - clientHeight / 2 / zoom,
    zoom,
  });
  await animationFrames(3);
  await selectAlone(state, id);
  const outset = state.overlay()?.outlines[0]?.outset === true;
  const corners = expectedHandles(state, id).filter((handle) => handle.length === 2);
  expectSameList(drawnHandles(state), outset ? corners : [], `${id}'s handles at 12 pixels`);
  const from = middleOf(state, id);
  await dragOnCanvas(state.canvas, from, { x: from.x + 20, y: from.y }, {
    ctrlKey: true,
  });
  const moved = expectDefined(state.block(id), `${id} after the drag`);
  expectTrue(
    moved.x > block.x && moved.w === block.w,
    `${id} moved, not resized`,
  );
}

/**
 * A point on a frame's name, above its top left corner, on the canvas.
 */
export function nameOf(state: HarnessState, frame: string): Point {
  return frameNamePoint(state, frame);
}

/**
 * A frame's name pill: its block header, which the board draws over the frame (spec 3.3).
 */
function namePill(frame: string): HTMLElement {
  const name = document.querySelector(`[data-name-of="${CSS.escape(frame)}"]`);
  if (!(name instanceof HTMLElement)) throw new StoryCheckError(`${frame} shows no name`);
  return name;
}

/**
 * Waits until a frame's name pill reads as hovered or selected (spec 3.3): its title in
 * `foreground`, which a name at rest never has (`muted-foreground`), and, when `selected`, its edge
 * in the selection blue, the line that ties the label to the block's own line. The pill fades
 * between its states, so it is read once the fade has landed.
 */
async function expectNameReads(frame: string, selected: boolean, what: string): Promise<void> {
  const ink = tokenChannels("--foreground");
  const blue = tokenChannels("--selection");
  await waitUntil(() => {
    const pill = namePill(frame);
    const style = getComputedStyle(pill);
    const titled = sameColor(computedChannels(style.color, `${what}'s title`), ink);
    const edged = !selected ||
      sameColor(computedChannels(style.borderTopColor, `${what}'s edge`), blue);
    return titled && edged;
  }, `${what} to have its title in --foreground${selected ? " and its edge in --selection" : ""}`);
}

/**
 * Hovers a point and lets the overlay draw it.
 */
async function hoverAt(state: HarnessState, at: Point): Promise<void> {
  await hoverOnCanvas(state.canvas, at);
  await animationFrames(1);
}

/**
 * The hover (#99): a card under the pointer is outlined one pixel in the selection blue, a
 * frame's name two pixels with its name turned blue, a selected block gets nothing extra, and a
 * block someone else holds is outlined in their color with `not-allowed`.
 */
export async function hoverOutlines(
  card: string,
  frame: string,
  plain?: string,
): Promise<void> {
  const state = await settledHarness();
  const blue = cssColorToNumber(
    getComputedStyle(document.documentElement).getPropertyValue("--selection"),
  );
  await hoverAt(state, middleOf(state, card));
  const onCard = state.overlay()?.hover;
  expectSameList(
    [onCard?.width, onCard?.color],
    [1, blue],
    `the hover on ${card}`,
  );
  await expectLineOnLeftEdge(state, card);
  await hoverAt(state, nameOf(state, frame));
  const onFrame = state.overlay()?.hover;
  expectSameList(
    [onFrame?.width, state.canvas.style.cursor],
    [2, "move"],
    `the hover on ${frame}`,
  );
  await expectNameReads(frame, false, `${frame}'s name under the pointer`);
  // A sticky is not outlined on hover (ADR-0442).
  if (plain !== undefined) {
    await hoverAt(state, middleOf(state, plain));
    expectTrue(state.overlay()?.hover === null, `no hover outline on the plain ${plain}`);
  }
  // Selected, the card gets nothing extra.
  await selectAlone(state, card);
  await hoverAt(state, middleOf(state, card));
  expectTrue(
    state.overlay()?.hover === null,
    `no hover on the selected ${card}`,
  );
  await pressKey("Escape");
  // Held by someone else: their color and not-allowed.
  state.lockBy(card, "Sam");
  await hoverAt(state, { x: 4, y: 4 });
  await hoverAt(state, middleOf(state, card));
  const held = state.overlay()?.hover;
  expectTrue(
    held !== null && held !== undefined && held.color !== blue,
    "the holder's color",
  );
  expectSameList(
    [state.canvas.style.cursor],
    ["not-allowed"],
    "the cursor over a held card",
  );
  state.lockBy(null);
}

/**
 * Every selected, hovered and edited thing on the board and the active tool, in the selection
 * blue (#93), read from the page: the overlay's pixels on a selected note, sticky and frame and
 * on a hovered card, a selected and a hovered frame's name, the border of a note being edited,
 * and the tool rail's active tool on its soft ground.
 */
export async function everySelectionColorIsBlue(): Promise<void> {
  const state = await settledHarness();
  for (const id of ["kind-note", "kind-sticky", "kind-frame"]) {
    await selectAlone(state, id);
    await expectLineOnLeftEdge(state, id, selectionLineOf(state, id));
  }
  await expectNameReads("kind-frame", true, "the selected frame's name");
  await pressKey("Escape");
  await hoverAt(state, middleOf(state, "kind-note"));
  await expectLineOnLeftEdge(state, "kind-note");
  await hoverAt(state, nameOf(state, "kind-frame"));
  await expectNameReads("kind-frame", false, "the hovered frame's name");
  await expectEditedNoteBlue(state, "kind-note");
  await expectActiveToolBlue();
}

/**
 * A note being edited wears the selection blue on its edge, never the kit's orange ring.
 */
async function expectEditedNoteBlue(
  state: HarnessState,
  id: string,
): Promise<void> {
  await doubleClickOnCanvas(state.canvas, middleOf(state, id));
  const view = await editorOf(id);
  const item = document.querySelector(
    `[data-block="${CSS.escape(id)}"][data-editing] .nui-item`,
  );
  if (!(item instanceof HTMLElement)) {
    throw new StoryCheckError(`${id}'s edited card is not drawn`);
  }
  expectSelectionBlue(
    computedChannels(
      getComputedStyle(item).borderTopColor,
      "the edited note's edge",
    ),
    "the edited note's edge",
  );
  // Escape in the editor ends the edit; a second Escape clears the selection.
  await pressOn(view, "Escape");
  await state.settled();
  expectSameList([state.edit().phase], ["idle"], "the edit after Escape");
  await pressKey("Escape");
}

/**
 * The tool rail's active tool (the kit's ToolRail, ADR-0076) draws its glyph in the selection blue
 * on its soft ground, which is the armed indicator under it (design specification 4.3.2).
 */
async function expectActiveToolBlue(): Promise<void> {
  // Find the active tool and its glyph.
  const active = document.querySelector(
    "[data-slot='tool-rail'] [aria-pressed='true']",
  );
  if (!(active instanceof HTMLElement)) {
    throw new StoryCheckError("the tool rail shows no active tool");
  }
  const icon = active.querySelector(".nui-toolbar-button__icon");
  if (!(icon instanceof Element)) {
    throw new StoryCheckError("the active tool has no glyph");
  }
  // The glyph is in the selection blue; the tool's ground is the soft selection token.
  const glyph = getComputedStyle(icon).color;
  expectSelectionBlue(
    computedChannels(glyph, "the active tool's glyph"),
    "the active tool",
  );
  // The armed tool's ground is one indicator, the tools island's own `::before` that slides under
  // the armed glyph, in `selection-soft`; the armed button draws no fill of its own (design
  // specification 4.3.2, `ARMED_INDICATOR_CSS`, #1795). It fades to its state over `duration-fast`,
  // so it is read once it has landed.
  const island = active.closest(".nui-tool-rail__tools");
  if (!(island instanceof HTMLElement)) {
    throw new StoryCheckError("the active tool is not in the rail's tools island");
  }
  const soft = tokenChannels("--selection-soft");
  await waitUntil(() => {
    const ground = computedChannels(
      getComputedStyle(island, "::before").backgroundColor,
      "the armed indicator's ground",
    );
    return sameColor(ground, soft);
  }, `the armed indicator's ground to be --selection-soft ${soft}`);
  expectTrue(
    getComputedStyle(active).backgroundColor === "rgba(0, 0, 0, 0)",
    "the armed button to draw no fill of its own",
  );
}

/**
 * The page takes the kit's selection tokens as they are (#1176), read from the page in the theme
 * shown: `--selection`, `--selection-foreground`, `--selection-soft` and the focus `--ring` are
 * each the kit's value, a label on a selection fill reads at 4.5:1, and a focus ring on the
 * current sidebar row at 3:1. A line's own measures (#1831) are the kit's too, and the canvas
 * reads each of them from the page.
 */
export async function selectionTokensAreTheKits(): Promise<void> {
  await settledHarness();
  const theme = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  for (const token of ["selection", "selection-foreground", "selection-soft"] as const) {
    const kit = channelsOf(Number.parseInt(color(token, theme).slice(1), 16));
    const shown = tokenChannels(`--${token}`);
    expectTrue(
      sameColor(shown, kit),
      `--${token} in ${theme} to be the kit's ${kit}, not ${shown}`,
    );
  }
  const ring = tokenChannels("--ring");
  expectTrue(
    sameColor(ring, tokenChannels("--selection")),
    `--ring in ${theme} to be --selection, not ${ring}`,
  );
  const label = contrastRatio(hexOf("--selection-foreground"), hexOf("--selection"));
  expectTrue(label >= 4.5, `a label on the selection in ${theme} at ${label.toFixed(2)}:1`);
  const focus = contrastRatio(hexOf("--ring"), hexOf("--sidebar-accent"));
  expectTrue(focus >= 3, `a focus ring on sidebar-accent in ${theme} at ${focus.toFixed(2)}:1`);
  lineMeasuresAreTheKits(theme);
}

/**
 * The canvas reads a line's own measures (#1831) from the page as the kit gives them.
 */
function lineMeasuresAreTheKits(theme: string): void {
  const page = getComputedStyle(document.documentElement);
  const line = readLineTokens((token) => page.getPropertyValue(token));
  expectSameList(
    [line.stretchSize, line.segmentLength, line.labelWidth],
    [
      SIZE_TOKENS["connector-stretch-size"],
      SIZE_TOKENS["connector-segment-length"],
      SIZE_TOKENS["connector-label-width"],
    ],
    `a line's sizes in ${theme}`,
  );
  expectSameList(
    [line.flowOn, line.flowOff, line.flowThickness],
    [
      LINE_TOKENS["connector-flow-on"],
      LINE_TOKENS["connector-flow-off"],
      LINE_TOKENS["connector-flow-thickness"],
    ],
    `a flowing line's measures in ${theme}`,
  );
}

/**
 * A token on the page's root as `#rrggbb`.
 */
function hexOf(token: string): string {
  const [red, green, blue] = tokenChannels(token);
  return `#${((red << 16) | (green << 8) | blue).toString(16).padStart(6, "0")}`;
}

/**
 * Waits until the board has drawn no frame for three frames, two seconds at most: a board seen
 * far out for the first time fills its squares in over a few frames (#159).
 */
async function boardAtRest(state: HarnessState): Promise<void> {
  let last = state.boardFrames();
  let still = 0;
  for (let wait = 0; wait < 120 && still < 3; wait++) {
    await animationFrames(1);
    const drawn = state.boardFrames();
    still = drawn === last ? still + 1 : 0;
    last = drawn;
  }
}

/**
 * On a board of 10,000 blocks with 200 selected (#99): the same selection again draws nothing,
 * and hovering 40 blocks draws only the overlay, never the board or its cards.
 */
export async function hoverDrawsOnlyTheOverlay(): Promise<void> {
  const state = await settledHarness();
  // The first 200 blocks wholly on screen, and 40 more to hover.
  const { clientWidth, clientHeight } = state.canvas;
  const onScreen = state.blocks().map((block) => block.id).filter((id) => {
    const rect = state.blockBounds(id);
    return rect !== undefined && rect.x >= 0 && rect.y >= 0 &&
      rect.x + rect.w <= clientWidth &&
      rect.y + rect.h <= clientHeight;
  });
  const selected = onScreen.slice(0, 200);
  expectSameList([selected.length], [200], "200 blocks on screen to select");
  state.select(selected);
  await animationFrames(3);
  expectSameList(
    [state.overlay()?.outlines.length],
    [200],
    "a line on each of the 200 selected",
  );
  await boardAtRest(state);
  const before = state.boardFrames();
  state.select([...selected]);
  await animationFrames(3);
  expectSameList(
    [state.boardFrames()],
    [before],
    "board frames after the same selection again",
  );
  // The blocks a hover outlines: a sticky is not outlined (ADR-0442).
  const outlined = (id: string): boolean => {
    const kind = state.block(id)?.kind;
    return kind !== undefined &&
      rulesOf(blockDefinition(kind), drawingOf(kind)).hoverOutline !== false;
  };
  for (const id of onScreen.slice(200).filter(outlined).slice(0, 40)) {
    await hoverAt(state, middleOf(state, id));
  }
  expectTrue(state.overlay()?.hover !== null, "a hover drawn at the end");
  expectSameList(
    [state.boardFrames()],
    [before],
    "board frames after 40 hovers",
  );
}

/**
 * Fifteen others' cursors at `step` of a circle each, over the top left of the board, which
 * `selection` gives the first of them as their own selection.
 */
function movingPeers(step: number, selection?: readonly string[]): ScenePeer[] {
  return Array.from({ length: 15 }, (_, index) => ({
    session: `story-peer-${index}`,
    name: `Writer ${index + 1}`,
    kind: index % 5 === 4 ? "agent" : "person",
    cursor: {
      x: 200 + (index % 5) * 240 + Math.cos(step / 8 + index) * 90,
      y: 200 + Math.floor(index / 5) * 200 + Math.sin(step / 8 + index) * 90,
    },
    ...(index === 0 && selection !== undefined ? { selection } : {}),
  }));
}

/**
 * Zooms in about the middle of the screen, from the fitted board, until the selected blocks on
 * screen are outlined one by one, as they are once no more than MAX_OUTLINES of them are on screen.
 */
async function outlinedClose(state: HarnessState): Promise<void> {
  const { clientWidth, clientHeight } = state.canvas;
  for (let step = 0; step < 8; step++) {
    await animationFrames(3);
    if ((state.overlay()?.outlines.length ?? 0) > 100) return;
    const { x, y, zoom } = state.camera();
    const closer = zoom * 1.5;
    state.setCamera({
      x: x + clientWidth / zoom / 2 - clientWidth / closer / 2,
      y: y + clientHeight / zoom / 2 - clientHeight / closer / 2,
      zoom: closer,
    });
  }
}

/**
 * The scene's frame counters now (#1312).
 */
function frameCounters(state: HarnessState) {
  return {
    board: state.boardFrames(),
    builds: state.overlayFrames(),
    paints: state.overlayPaints(),
    peers: state.peerFrames(),
  };
}

/**
 * On a board of 10,000 blocks with every block selected (Ctrl+A, #1312): fifteen others'
 * cursors moving every frame for a second draw their own layer each frame and leave the overlay
 * as it was, neither its frame built again nor its canvas painted, beyond the board's own frames;
 * a change to one of their selections draws the overlay again, outlined in their color.
 */
export async function peerCursorsLeaveTheOverlay(): Promise<void> {
  const state = await settledHarness();
  state.run("board.selection.all", {});
  await waitForList(() => [state.selection().length > 1_000], [true], "every block selected");
  // Close enough that the blocks on screen are outlined one by one, which past MAX_OUTLINES on
  // screen leaves to the box alone.
  await outlinedClose(state);
  await boardAtRest(state);
  const drawn = state.overlay();
  const outlined = drawn?.outlines.length ?? 0;
  expectTrue(outlined > 100, `the selection outlined on screen, ${outlined} blocks`);
  // The first presence names the person's own session, whose locks the overlay leaves out: that
  // draws it once. The cursors then move.
  state.peers(movingPeers(0));
  await animationFrames(2);
  const kept = state.overlay();
  const before = frameCounters(state);
  for (let step = 1; step <= 60; step++) {
    state.peers(movingPeers(step));
    await animationFrames(1);
  }
  const after = frameCounters(state);
  const board = after.board - before.board;
  const peerOnly = after.peers - before.peers - board;
  expectTrue(peerOnly >= 30, `${peerOnly} frames drew only the cursors`);
  expectSameList(
    [after.builds - before.builds - board, after.paints - before.paints - board],
    [0, 0],
    "overlay builds and paints beyond the board's frames while the cursors moved",
  );
  if (board === 0) expectTrue(state.overlay() === kept, "the overlay's frame kept as it was");
  // One of them selecting a block on screen is the overlay's to draw, in the frame it arrives.
  const { clientWidth, clientHeight } = state.canvas;
  const shown = state.selection().find((id) => {
    const rect = state.blockBounds(id);
    return rect !== undefined && rect.x >= 0 && rect.y >= 0 && rect.x + rect.w <= clientWidth &&
      rect.y + rect.h <= clientHeight;
  });
  state.peers(movingPeers(61, [expectDefined(shown, "a selected block on screen")]));
  await waitForList(
    () => [(state.overlay()?.peerSelections?.length ?? 0) > 0],
    [true],
    "their selection outlined",
  );
  expectTrue(state.overlayFrames() > after.builds, "the overlay drawn for their selection");
  state.peers([]);
}
