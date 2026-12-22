/// <reference lib="dom" />
/**
 * @module
 * Play steps for connector labels (`Canvas/Board/Connector labels`, #67): every label on the
 * board is drawn once, as text, centered on its place along its line on a chip in the board's
 * color; a long label wraps and keeps its line break; an aligned label turns with its line; a
 * line from before labels had places shows its one label; and zoomed out past where they could
 * be read, no label is drawn.
 */
import { boardToScreen, pointAlong } from "@notorious/canvas";
import { labelsOf } from "@notorious/model/blocks";
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import {
  animationFrames,
  clickOnCanvas,
  doubleClickOnCanvas,
  dragOnCanvas,
  pressKey,
} from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * The label elements drawn now.
 */
function drawnLabels(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("[data-label-of]")];
}

/**
 * The drawn label of connector `id` with label id `label`.
 */
function drawnLabel(id: string, label: string): HTMLElement {
  const found = drawnLabels().find((element) =>
    element.dataset["labelOf"] === id && element.dataset["label"] === label
  );
  return expectDefined(found, `the label ${label} of ${id}`);
}

/**
 * Checks every label is drawn as its text, centered on its place along its drawn line, within
 * two pixels.
 */
function expectLabelsOnTheirPlaces(state: HarnessState): void {
  // Measure from the canvas's own corner, as the camera's screen points are.
  const canvas = state.canvas.getBoundingClientRect();
  for (const line of state.connectors()) {
    const path = expectDefined(
      state.connectorPaths().get(line.id),
      `${line.id} drawn`,
    );
    for (const label of labelsOf(line)) {
      const element = drawnLabel(line.id, label.id);
      expectEqual(
        element.textContent,
        label.text,
        `${line.id}'s ${label.id} as text`,
      );
      const point = expectDefined(
        pointAlong(path.line, label.position) ?? undefined,
        "a point",
      );
      const screen = boardToScreen(state.camera(), point);
      const box = element.getBoundingClientRect();
      const off = Math.hypot(
        box.left + box.width / 2 - canvas.left - screen.x,
        box.top + box.height / 2 - canvas.top - screen.y,
      );
      expectTrue(
        off <= 2,
        `${line.id}'s ${label.id} on its place (${off.toFixed(1)} px off)`,
      );
    }
  }
}

/**
 * Every label drawn as text at its place, wrapped, turned and on its chip as it asks.
 */
export async function connectorLabels(): Promise<void> {
  const state = await settledHarness();
  const expected = state.connectors().reduce(
    (sum, line) => sum + labelsOf(line).length,
    0,
  );
  await waitUntil(
    () => drawnLabels().length === expected,
    `${expected} labels drawn`,
  );
  expectLabelsOnTheirPlaces(state);
  // The long label wraps onto more lines than it has breaks; the chip hides the line under it.
  const long = drawnLabel("line-long", "l1");
  expectTrue(
    long.getBoundingClientRect().height > 2 * 20 * state.camera().zoom,
    "wrapped",
  );
  expectTrue(
    getComputedStyle(long).backgroundColor !== "rgba(0, 0, 0, 0)",
    "on a chip",
  );
  expectTrue(
    drawnLabel("line-aligned", "l1").style.transform.includes("rotate("),
    "turned",
  );
  expectEqual(
    drawnLabel("line-old", "label").textContent,
    "from before",
    "the old label",
  );
  // A label at 24 units in red: taller than a caption, in the palette's red, not the theme's text.
  const big = drawnLabel("line-big", "l1");
  const short = drawnLabel("line-short", "l1");
  const ratio = big.getBoundingClientRect().height /
    short.getBoundingClientRect().height;
  expectTrue(
    ratio > 1.5,
    `the big label drawn larger (${ratio.toFixed(2)} times)`,
  );
  expectTrue(
    getComputedStyle(big).color !== getComputedStyle(short).color,
    "the big label in its own color",
  );
  // Zoomed out past where they could be read, none is drawn; back in, all are.
  const camera = state.camera();
  state.setCamera({ ...camera, zoom: 0.2 });
  await animationFrames(3);
  await waitUntil(() => drawnLabels().length === 0, "no labels far out");
  state.setCamera(camera);
  await waitUntil(() => drawnLabels().length === expected, "the labels back");
}

/**
 * The label editor open now: the drawn label typed into in place.
 */
function labelEditor(): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    '[data-label-of][contenteditable="plaintext-only"]',
  );
}

/**
 * The screen point a share along a connector's drawn line, as the camera shows it.
 */
function alongLine(state: HarnessState, id: string, share: number) {
  const path = expectDefined(state.connectorPaths().get(id), `${id} drawn`);
  const point = expectDefined(
    pointAlong(path.line, share) ?? undefined,
    "a point",
  );
  return boardToScreen(state.camera(), point);
}

/**
 * Types at the end of the label editor's text, as a person's keys would.
 */
function typeInEditor(text: string): void {
  const editor = expectDefined(labelEditor() ?? undefined, "the label editor");
  editor.focus();
  // At the end of what it holds, wherever the click put the caret.
  const range = document.createRange();
  range.selectNodeContents(editor);
  range.collapse(false);
  globalThis.getSelection()?.removeAllRanges();
  globalThis.getSelection()?.addRange(range);
  document.execCommand("insertText", false, text);
}

/**
 * Presses a key in the label editor.
 */
function keyInEditor(key: string, shiftKey = false): void {
  const editor = expectDefined(labelEditor() ?? undefined, "the label editor");
  editor.dispatchEvent(
    new KeyboardEvent("keydown", {
      key,
      shiftKey,
      bubbles: true,
      cancelable: true,
    }),
  );
}

/**
 * The labels of connector `id` as the board holds them.
 */
function labelsOfLine(state: HarnessState, id: string) {
  const line = state.connectors().find((each) => each.id === id);
  return line === undefined ? [] : labelsOf(line);
}

/**
 * A double click on a line opens a label there for typing in place; typed and Enter, it is one
 * change, at the place clicked; a double click on it edits it with what it holds, Escape keeps
 * what was typed, and Enter on the selected line opens its first label.
 */
export async function labelTypedInPlace(): Promise<void> {
  const state = await settledHarness();
  await waitUntil(
    () => state.connectorPaths().has("line-plain"),
    "the plain line drawn",
  );
  // A double click at the middle of the plain line: a new label there, typed and Enter.
  const before = state.log().length;
  await doubleClickOnCanvas(state.canvas, alongLine(state, "line-plain", 0.5));
  await waitUntil(
    () => labelEditor() !== null,
    "the label editor open on the line",
  );
  typeInEditor("yes");
  expectEqual(
    labelEditor()?.textContent,
    "yes",
    "the typing shown on the board at once",
  );
  keyInEditor("Enter");
  await waitUntil(
    () => labelsOfLine(state, "line-plain").length === 1,
    "the label saved",
  );
  const [saved] = labelsOfLine(state, "line-plain");
  expectEqual(saved?.text, "yes", "its text");
  expectTrue(
    Math.abs((saved?.position ?? 0) - 0.5) < 0.02,
    `near the middle (${saved?.position})`,
  );
  expectEqual(labelEditor(), null, "the editor closed");
  const runs = state.log().slice(before).filter((entry) => entry.kind === "run");
  expectEqual(runs.length, 1, "one change");
  // A double click on the label edits it; Shift Enter adds a line, Escape keeps the text.
  await animationFrames(3);
  const label = drawnLabel("line-plain", saved?.id ?? "");
  const box = label.getBoundingClientRect();
  const canvas = state.canvas.getBoundingClientRect();
  await doubleClickOnCanvas(state.canvas, {
    x: box.left + box.width / 2 - canvas.left,
    y: box.top + box.height / 2 - canvas.top,
  });
  await waitUntil(
    () => labelEditor()?.textContent === "yes",
    "the label open with its text",
  );
  typeInEditor(" please");
  keyInEditor("Escape");
  await waitUntil(
    () => labelsOfLine(state, "line-plain")[0]?.text === "yes please",
    "Escape keeps the text",
  );
  await openFirstLabelThenClickAway(state);
}

/**
 * Enter on the plain line selected alone opens its first label, and a click away from the
 * editor keeps what was typed.
 */
async function openFirstLabelThenClickAway(state: HarnessState): Promise<void> {
  await waitUntil(
    () => state.connectorPaths().has("line-plain"),
    "the line drawn again",
  );
  await clickOnCanvas(state.canvas, alongLine(state, "line-plain", 0.25));
  await waitUntil(
    () => state.connectorSelection().includes("line-plain"),
    "the line selected",
  );
  await pressKey("Enter");
  await waitUntil(
    () => labelEditor()?.textContent === "yes please",
    "Enter opens the label",
  );
  // A click away keeps what was typed.
  typeInEditor("!");
  await clickOnCanvas(state.canvas, { x: 20, y: 20 });
  await waitUntil(() => labelEditor() === null, "closed by a click away");
  await waitUntil(
    () => labelsOfLine(state, "line-plain")[0]?.text === "yes please!",
    "a click away keeps the text",
  );
}

/**
 * The screen point at the middle of a drawn label, as the canvas takes a press.
 */
function labelMiddle(state: HarnessState, id: string, label: string) {
  const box = drawnLabel(id, label).getBoundingClientRect();
  const canvas = state.canvas.getBoundingClientRect();
  return {
    x: box.left + box.width / 2 - canvas.left,
    y: box.top + box.height / 2 - canvas.top,
  };
}

/**
 * Types the label "go" in place at the middle of the plain line, waits for it to be saved, and
 * answers its id.
 */
async function typeGoLabelAtMiddle(state: HarnessState): Promise<string> {
  await doubleClickOnCanvas(state.canvas, alongLine(state, "line-plain", 0.5));
  await waitUntil(
    () => labelEditor() !== null,
    "the label editor open on the line",
  );
  typeInEditor("go");
  keyInEditor("Enter");
  await waitUntil(
    () => labelsOfLine(state, "line-plain").length === 1,
    "the label saved",
  );
  return expectDefined(labelsOfLine(state, "line-plain")[0]?.id, "its id");
}

/**
 * A label dragged past the start of its line stops at the start, one change, and is drawn there;
 * a double click on an empty part of the line adds a second label there; and the labels sit over
 * the overlay, so a selected line's mark passes behind their text (#108).
 */
export async function labelDraggedAlong(): Promise<void> {
  const state = await settledHarness();
  const overlay = expectDefined(
    document.querySelector("[data-layer=overlay]") ?? undefined,
    "the overlay",
  );
  const layer = expectDefined(
    drawnLabel("line-old", "label").parentElement?.parentElement ?? undefined,
    "the label layer",
  );
  expectTrue(
    (overlay.compareDocumentPosition(layer) &
      Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    "the labels drawn over the overlay",
  );
  const id = await typeGoLabelAtMiddle(state);
  await animationFrames(3);
  // Dragged well past the line's start: it stops at the start, one change.
  const start = alongLine(state, "line-plain", 0);
  const middle = alongLine(state, "line-plain", 0.5);
  const before = state.log().length;
  await dragOnCanvas(state.canvas, labelMiddle(state, "line-plain", id), {
    x: start.x + (start.x - middle.x),
    y: start.y + (start.y - middle.y) + 30,
  });
  await waitUntil(
    () => labelsOfLine(state, "line-plain")[0]?.position === 0,
    "set at the start",
  );
  const runs = state.log().slice(before).filter((entry) => entry.kind === "run");
  expectEqual(runs.length, 1, "one change on release");
  await animationFrames(3);
  const drawn = labelMiddle(state, "line-plain", id);
  const off = Math.hypot(drawn.x - start.x, drawn.y - start.y);
  expectTrue(
    off <= 2,
    `drawn at the line's start (${off.toFixed(1)} pixels off)`,
  );
  // A double click on an empty part of the line adds a second label there.
  await doubleClickOnCanvas(state.canvas, alongLine(state, "line-plain", 0.7));
  await waitUntil(() => labelEditor() !== null, "a second label opened");
  typeInEditor("then");
  keyInEditor("Enter");
  await waitUntil(
    () => labelsOfLine(state, "line-plain").length === 2,
    "two labels",
  );
  const second = labelsOfLine(state, "line-plain").find((label) => label.text === "then");
  expectTrue(
    Math.abs((second?.position ?? 0) - 0.7) < 0.02,
    `near 0.7 (${second?.position})`,
  );
}
