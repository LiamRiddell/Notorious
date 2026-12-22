/// <reference lib="dom" />
/**
 * @module
 * The drawing stories' plays (#167, ADR-0106): every drawing drawn as its outline close up and far
 * out, the highlighter at 35 percent; P draws a line that becomes one drawing, the pen staying
 * picked and the drawing not selected, and undo taking it away; Shift+P draws with the
 * highlighter; and Shift holds a line drawn at 50 degrees to 45.
 */
import { boardToScreen } from "@notorious/canvas";
import { strokePointsOf } from "@notorious/model/blocks";
import { STROKE } from "@notorious/plugin-drawings/model";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectDefined, expectEqual, expectNear, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, dragOnCanvas, pressKey } from "./gestures.ts";
import { railReady } from "./railPlays.ts";

/**
 * The drawings in the fixture, by id.
 */
const DRAWINGS = [
  "stroke-wave",
  "stroke-highlight",
  "stroke-dot",
  "stroke-line",
  "stroke-faded",
  "stroke-turned",
];

/**
 * The card of a drawing, by its block id, or null while it is not drawn as a card.
 */
function drawingCard(id: string): SVGPathElement | null {
  return document.querySelector<SVGPathElement>(
    `[data-block="${id}"] [data-stroke-card] path`,
  );
}

/**
 * Close up, every drawing is its outline filled as SVG in its ink, the highlighter's at 35 percent.
 */
export async function everyDrawingDrawn(): Promise<void> {
  const state = await settledHarness();
  for (const id of DRAWINGS) {
    expectEqual(state.block(id)?.kind, STROKE.kind, `${id} is a drawing`);
    await waitUntil(
      () => (drawingCard(id)?.getAttribute("d") ?? "").length > 0,
      `${id}'s card`,
    );
  }
  const highlight = expectDefined(
    drawingCard("stroke-highlight") ?? undefined,
    "the highlight",
  );
  expectEqual(
    highlight.getAttribute("fill-opacity"),
    "0.35",
    "the highlighter at 35 percent",
  );
  expectEqual(
    drawingCard("stroke-wave")?.getAttribute("fill-opacity"),
    "1",
    "the pen opaque",
  );
}

/**
 * The pressures of a drawing's stored points, in order.
 */
function pressuresOf(state: Awaited<ReturnType<typeof settledHarness>>, id: string): number[] {
  const points = state.block(id)?.points ?? [];
  return strokePointsOf(points).map((point) => point.pressure);
}

/**
 * The pressure presets are each drawn (#3458): the wave a pen made carries the pressures it
 * measured and is drawn opaque, the straight line and the dot a mouse made carry none (the kept 0.5,
 * so their width is made up from their speed), and the highlighter keeps its one width at 35
 * percent whatever it carried.
 */
export async function pressurePresetsDrawn(): Promise<void> {
  const state = await settledHarness();
  // Each drawing of the fixture is drawn as a card before its pressures are read.
  for (const id of ["stroke-wave", "stroke-line", "stroke-dot", "stroke-highlight"]) {
    await waitUntil(() => (drawingCard(id)?.getAttribute("d") ?? "").length > 0, `${id}'s card`);
  }
  expectTrue(state.block("stroke-wave") !== undefined, "the pen's wave");
  const wave = pressuresOf(state, "stroke-wave");
  expectTrue(new Set(wave).size > 10, "the pen measured a different pressure along its line");
  expectTrue(wave.every((pressure) => pressure > 0 && pressure <= 1), "each in range");
  for (const id of ["stroke-line", "stroke-dot", "stroke-highlight"]) {
    expectTrue(
      pressuresOf(state, id).every((pressure) => pressure === 0.5),
      `${id} carries no pressure`,
    );
  }
  expectEqual(drawingCard("stroke-wave")?.getAttribute("fill-opacity"), "1", "the pen opaque");
  expectEqual(
    drawingCard("stroke-line")?.getAttribute("fill-opacity"),
    "1",
    "the mouse's line opaque",
  );
  expectEqual(
    drawingCard("stroke-highlight")?.getAttribute("fill-opacity"),
    "0.35",
    "the highlighter at 35 percent",
  );
}

/**
 * Far out the scene draws each drawing itself: the dot's middle is inked, the board beside it not.
 */
export async function drawingsFarOut(): Promise<void> {
  const state = await settledHarness();
  await animationFrames(4);
  const dot = expectDefined(
    state.blockOnScreen("stroke-dot"),
    "the dot on screen",
  );
  const ink = state.drawnColorAt(dot);
  const beside = state.drawnColorAt({ x: dot.x + 40, y: dot.y - 40 });
  expectTrue(
    ink.some((channel, at) => Math.abs(channel - (beside[at] ?? 0)) > 30),
    `the dot is drawn: ${ink.join(",")} against ${beside.join(",")}`,
  );
}

/**
 * Draws a line with the tool picked by `key` from a point on the empty board, and answers the
 * drawing it made.
 */
async function drawLine(
  key: string,
  shiftKey: boolean,
  offset: { readonly x: number; readonly y: number },
  holdShift = false,
): Promise<{ readonly id: string; readonly points: readonly number[] }> {
  // The tool picked by its key.
  const state = await settledHarness();
  await railReady();
  await pressKey(key, { shiftKey });
  await waitUntil(
    () => useBoardStore.getState().tool === STROKE.kind,
    "the pen",
  );
  // A line drawn from a point on the empty board, which adds one drawing.
  const before = new Set(state.blocks().map((block) => block.id));
  const from = expectDefined(state.emptyPoint(), "a point on the empty board");
  await dragOnCanvas(
    state.canvas,
    from,
    { x: from.x + offset.x, y: from.y + offset.y },
    { steps: 12, shiftKey: holdShift },
  );
  await waitUntil(
    () => state.blocks().length === before.size + 1,
    "the drawing added",
  );
  const added = expectDefined(
    state.blocks().find((block) => !before.has(block.id)),
    "it",
  );
  expectEqual(added.kind, STROKE.kind, "a drawing");
  return { id: added.id, points: added.points ?? [] };
}

/**
 * P draws a line: one drawing, the pen still picked and nothing selected, and undo takes it away.
 */
export async function penDrawsALine(): Promise<void> {
  const state = await settledHarness();
  const { id, points } = await drawLine("p", false, { x: 160, y: 60 });
  expectTrue(
    points.length >= 6 && points.length % 3 === 0,
    `points: ${points.length}`,
  );
  expectEqual(useBoardStore.getState().tool, STROKE.kind, "the pen stays");
  expectEqual(
    state.selection().includes(id),
    false,
    "the drawing is not selected",
  );
  expectEqual(state.block(id)?.style.pen, "pen", "drawn with the pen");
  await pressKey("z", { ctrlKey: true });
  await waitUntil(() => state.block(id) === undefined, "undo takes it away");
  // Escape puts the pen down.
  await pressKey("Escape");
  await waitUntil(
    () => useBoardStore.getState().tool === "select",
    "back to Select",
  );
}

/**
 * Shift+P draws with the highlighter: yellow, 16 units wide, at 35 percent.
 */
export async function highlighterByShiftP(): Promise<void> {
  const state = await settledHarness();
  const { id } = await drawLine("P", true, { x: 200, y: 20 });
  const style = state.block(id)?.style;
  expectEqual(style?.pen, "highlighter", "the highlighter");
  expectEqual(style?.border, "yellow", "in yellow");
  await waitUntil(() => drawingCard(id) !== null, "its card");
  expectEqual(
    drawingCard(id)?.getAttribute("fill-opacity"),
    "0.35",
    "at 35 percent",
  );
  await pressKey("Escape");
}

/**
 * Shift held, a line drawn at 50 degrees is drawn at 45: two points, as far across as down.
 */
export async function shiftHoldsTheLine(): Promise<void> {
  const angle = (50 * Math.PI) / 180;
  const { points } = await drawLine("p", false, {
    x: Math.round(Math.cos(angle) * 160),
    y: Math.round(Math.sin(angle) * 160),
  }, true);
  const line = strokePointsOf(points);
  expectEqual(line.length, 2, "one straight segment");
  const [start, end] = line;
  if (start === undefined || end === undefined) return;
  expectNear(end.x - start.x, end.y - start.y, 1, "45 degrees");
  await pressKey("Escape");
}

/**
 * E picks the eraser; a swipe across the wave and the blue line removes both in one change, never
 * the sticky under the highlight; undo brings both back in one step (#201).
 */
export async function eraserRemovesTwo(): Promise<void> {
  const state = await settledHarness();
  // E picks the eraser.
  await railReady();
  await pressKey("e");
  await waitUntil(
    () => useBoardStore.getState().tool === "erase",
    "the eraser",
  );
  // One swipe across the wave and the blue line, clear of the highlighted sticky.
  const before = state.blocks().length;
  // From above the wave to the middle of the blue line: the path crosses the wave near x = 224
  // and ends on the line, in board units.
  const from = boardToScreen(state.camera(), { x: 150, y: -20 });
  const to = boardToScreen(state.camera(), { x: 370, y: 330 });
  await dragOnCanvas(state.canvas, from, to, { steps: 40 });
  await waitUntil(
    () => state.blocks().length === before - 2,
    "two drawings erased",
  );
  expectEqual(state.block("stroke-wave"), undefined, "the wave erased");
  expectEqual(state.block("stroke-line"), undefined, "the line erased");
  expectEqual(
    state.block("sticky-under")?.kind,
    "sticky",
    "the sticky is never erased",
  );
  expectEqual(useBoardStore.getState().tool, "erase", "the eraser stays");
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => state.blocks().length === before,
    "undo brings both back at once",
  );
  await pressKey("Escape");
}

/**
 * A swipe of the eraser over the sticky alone erases nothing (#201).
 */
export async function eraserSparesCards(): Promise<void> {
  const state = await settledHarness();
  await railReady();
  await pressKey("e");
  await waitUntil(
    () => useBoardStore.getState().tool === "erase",
    "the eraser",
  );
  const before = state.blocks().length;
  const sticky = expectDefined(
    state.blockOnScreen("sticky-under"),
    "the sticky on screen",
  );
  // Down the sticky's lower part, below the highlight.
  await dragOnCanvas(
    state.canvas,
    { x: sticky.x - 60, y: sticky.y + 70 },
    { x: sticky.x + 60, y: sticky.y + 70 },
  );
  await animationFrames(4);
  expectEqual(state.blocks().length, before, "nothing erased");
  await pressKey("Escape");
}
