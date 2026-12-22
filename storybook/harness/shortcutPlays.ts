/// <reference lib="dom" />
/**
 * @module
 * The board's shortcuts on the real board (#156, #145), through the app's own dispatcher, key
 * map and command runner: the reference whiteboard's tool letters, and the letters of tools not
 * built doing nothing; a sticky placed with N and the tool back to Select with the sticky open;
 * Undo and Redo under the rail following the history; "Single-key shortcuts" off leaving Ctrl keys
 * working; the Escape order; keys paused while a menu has the keyboard; keys from other keyboard
 * layouts; and the board hearing only the zoom keys while a note is edited. Keys are dispatched on
 * what has focus, as the browser sends them.
 */
import { viewsInOrder } from "../../packages/app/src/blocks/registry.ts";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, pressOn, waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, dragOnCanvas, waitForSteadyCamera } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { historyToolbar, keyOnFocus, pinOnRail, railButton, railReady } from "./railPlays.ts";

/**
 * Clicks an empty point of the board, leaving nothing selected.
 */
async function clickEmpty(state: HarnessState): Promise<void> {
  await clickOnCanvas(
    state.canvas,
    expectDefined(state.emptyPoint(), "an empty point"),
  );
  expectSameList(state.selection(), [], "nothing selected");
}

/**
 * Presses `key` (with `fields`, Shift for a chord) and expects it to pick `tool`, lighting `slot`.
 */
async function keyPicks(
  state: HarnessState,
  key: string,
  tool: string,
  slot: string,
  fields: KeyboardEventInit = {},
): Promise<void> {
  await keyOnFocus(key, fields);
  expectEqual(state.tool(), tool, `the tool after ${key}`);
  expectEqual(railButton(slot).getAttribute("aria-pressed"), "true", `${slot} lit by ${key}`);
}

/**
 * The reference whiteboard's letters pick their tools (D note, N sticky, F frame, S shapes, T text,
 * L line, H hand, V select), the rail's slot lights with each, R and O pick the shape tool with
 * their outline (#63), P the pen (#167), K the stamp (#1310), Y the table (#1250), E the eraser
 * (#201), the Russian layout's V reaches Select, C the comment tool (#208), Shift+M the Mermaid
 * diagram's (#1412), and Q waits for its tool.
 */
export async function lettersPickTools(): Promise<void> {
  const state = await settledHarness();
  await railReady();
  // A fresh rail pins the reference whiteboard's seven; the keys of the tools it leaves to the
  // panel light their slot once it is pinned, as a person pins it from the panel.
  await pinOnRail("note", "stamp", "table", "mermaid");
  await clickEmpty(state);
  // Each kind's letter from its view (D, N, F), then the line, the hand and Select. A kind with
  // no tool of its own (a board link) has no letter; a key held with Shift is pressed below.
  const letters: [string, string, string][] = [
    ...viewsInOrder().flatMap((view): [string, string, string][] =>
      view.tool === null || view.tool.key.includes("+")
        ? []
        : [[view.tool.key.toLowerCase(), view.kind, view.kind]]
    ),
    // The line lives in the Shapes and lines slot (fiveStars 02).
    ["l", "connect", "shape"],
    ["h", "hand", "select"],
    ["v", "select", "select"],
  ];
  expectEqual(
    letters.map(([key]) => key).join(""),
    "dnfstpkylhv",
    "The reference whiteboard's letters",
  );
  for (const [key, tool, slot] of letters) await keyPicks(state, key, tool, slot);
  // S opened the Shapes flyout; Escape closes it before the next letters.
  await keyOnFocus("Escape");
  for (const key of ["r", "o"]) {
    await keyOnFocus(key);
    expectEqual(state.tool(), "shape", `the tool after ${key}`);
  }
  await keyOnFocus("v");
  // E picks the eraser (#201), lighting the Pen slot.
  await keyPicks(state, "e", "erase", "stroke");
  await keyOnFocus("v");
  // C picks the comment tool (#208), lighting the Comment slot.
  await keyPicks(state, "c", "comment", "comment");
  await keyOnFocus("v");
  // Shift+M picks the Mermaid diagram's tool (#1412); M alone stays the minimap's.
  await keyPicks(state, "M", "mermaid", "mermaid", { code: "KeyM", shiftKey: true });
  await keyOnFocus("v");
  // Q waits for its tool.
  await keyOnFocus("q");
  expectEqual(state.tool(), "select", "q waits for its tool");
  await keyOnFocus("n");
  await keyOnFocus("м", { code: "KeyV" });
  expectEqual(state.tool(), "select", "the Russian layout's V");
}

/**
 * N, then a click: one sticky where it was clicked, selected and waiting for typing, and the tool
 * back to Select.
 */
export async function stickyPlacedOnce(): Promise<void> {
  const state = await settledHarness();
  await clickEmpty(state);
  const count = state.blocks().length;
  await keyOnFocus("n");
  await clickOnCanvas(
    state.canvas,
    expectDefined(state.emptyPoint(), "an empty point"),
  );
  await waitUntil(
    () => state.blocks().length === count + 1,
    "the sticky added",
  );
  const added = state.blocks()[count];
  expectEqual(added?.kind, "sticky", "what N added");
  expectEqual(state.tool(), "select", "the sticky tool is one-time");
  // A new sticky waits selected, its handles showing, for typing to open its text (design T7).
  await waitUntil(
    () => state.selection().includes(added?.id ?? ""),
    "the new sticky selected",
  );
  expectEqual(state.edit().phase, "idle", "no editor opens by itself");
}

/**
 * Whether a history button is off: the rail's Undo and Redo stay reachable while off, so they say
 * `aria-disabled` and are never the native `disabled` (#1715).
 */
function isOff(button: HTMLButtonElement): boolean {
  return button.getAttribute("aria-disabled") === "true";
}

/**
 * The Undo and Redo buttons.
 */
function historyButtons(): [HTMLButtonElement, HTMLButtonElement] {
  const group = expectDefined(
    historyToolbar() ?? undefined,
    "Undo and Redo under the rail",
  );
  const [undo, redo] = [...group.querySelectorAll("button")];
  return [expectDefined(undo, "Undo"), expectDefined(redo, "Redo")];
}

/**
 * A fresh board dims Undo and Redo; a placed sticky lights Undo; Undo takes it back and lights
 * Redo; Redo brings it back.
 */
export async function undoFollowsHistory(): Promise<void> {
  const state = await settledHarness();
  await railReady();
  expectTrue(
    historyButtons().every(isOff),
    "both dimmed on a fresh board",
  );
  await stickyPlacedOnce();
  const count = state.blocks().length;
  await waitUntil(
    () => !isOff(historyButtons()[0]),
    "Undo lit by the change",
  );
  expectTrue(isOff(historyButtons()[1]), "Redo still dimmed");
  historyButtons()[0].click();
  await waitUntil(
    () => state.blocks().length === count - 1,
    "the sticky taken back",
  );
  await waitUntil(() => !isOff(historyButtons()[1]), "Redo lit by the undo");
  historyButtons()[1].click();
  await waitUntil(() => state.blocks().length === count, "the sticky back");
  expectEqual(useBoardStore.getState().history.redo, 0, "nothing left to redo");
}

/**
 * A sticky moved, the view panned far away and Ctrl+Z pressed (#196, #1715): the sticky goes back
 * and is selected, and the camera glides there at its zoom, so no message is needed.
 */
export async function undoOffScreenGlidesThere(): Promise<void> {
  const state = await settledHarness();
  await clickEmpty(state);
  // The per-kind board's sticky, dragged 200 units right.
  const sticky = expectDefined(state.block("kind-sticky"), "the sticky");
  const from = expectDefined(
    state.blockOnScreen(sticky.id),
    "the sticky on screen",
  );
  const zoom = state.camera().zoom;
  await dragOnCanvas(state.canvas, from, { x: from.x + 200 * zoom, y: from.y });
  await waitUntil(
    () => state.block(sticky.id)?.x !== sticky.x,
    "the sticky moved",
  );
  // The view goes far away, with nothing selected, and Ctrl+Z goes to the board.
  await clickEmpty(state);
  const away = { x: sticky.x + 50_000, y: sticky.y + 50_000, zoom };
  state.setCamera(away);
  await waitForSteadyCamera(() => state.camera());
  expectDefined(state.canvas.parentElement ?? undefined, "the board's element")
    .focus();
  await keyOnFocus("z", { ctrlKey: true });
  await waitUntil(
    () => state.block(sticky.id)?.x === sticky.x,
    "Ctrl+Z put the sticky back",
  );
  // Selected where it went back to, and the camera glides there at its zoom (§4.11.1, #1715).
  expectSameList(
    state.selection(),
    [sticky.id],
    "the sticky the undo touched is selected",
  );
  await waitForSteadyCamera(() => state.camera());
  expectEqual(state.camera().zoom, away.zoom, "the zoom kept");
  const shown = expectDefined(state.blockOnScreen(sticky.id), "the sticky after the glide");
  const { clientWidth: width, clientHeight: height } = state.canvas;
  expectTrue(
    shown.x > 0 && shown.y > 0 && shown.x < width && shown.y < height,
    "the glide brings the sticky on screen",
  );
  const said = state.log().flatMap((event) => event.kind === "say" ? [event.message] : []);
  expectTrue(
    !said.some((text) => text.includes("off screen")),
    "no message: the camera went there",
  );
}

/**
 * With "Single-key shortcuts" off, N does nothing, the rail still picks the sticky, and Ctrl+Z
 * still undoes.
 */
export async function singleKeysOff(): Promise<void> {
  const state = await settledHarness();
  await railReady();
  await clickEmpty(state);
  document.documentElement.dataset["singleKeys"] = "off";
  try {
    // N alone does nothing, but the rail still arms the sticky tool.
    await keyOnFocus("n");
    expectEqual(state.tool(), "select", "N with single-key shortcuts off");
    railButton("sticky").click();
    expectEqual(state.tool(), "sticky", "the rail still picks it");
    const count = state.blocks().length;
    await clickOnCanvas(
      state.canvas,
      expectDefined(state.emptyPoint(), "an empty point"),
    );
    await waitUntil(
      () => state.blocks().length === count + 1,
      "the sticky added",
    );
    const added = state.blocks()[count];
    await waitUntil(
      () => state.selection().includes(added?.id ?? ""),
      "the new sticky selected",
    );
    // Modified shortcuts are not single keys, so Ctrl+Z still undoes the sticky.
    expectDefined(
      state.canvas.parentElement ?? undefined,
      "the board's element",
    ).focus();
    await keyOnFocus("z", { ctrlKey: true });
    await waitUntil(() => state.blocks().length === count, "Ctrl+Z undid it");
  } finally {
    delete document.documentElement.dataset["singleKeys"];
  }
}

/**
 * With a shape tool armed from its slot and a note selected: the first Escape closes the flyout
 * the press opened, the next returns to Select and keeps the note, and one more clears the
 * selection. (A letter with a note selected types into it, design T4, so the slot arms the tool.)
 */
export async function escapeOrder(id: string): Promise<void> {
  const state = await settledHarness();
  await clickOnCanvas(state.canvas, expectDefined(state.blockOnScreen(id), id));
  expectSameList(state.selection(), [id], "the note selected");
  railButton("shape").click();
  await waitUntil(() => state.tool() !== "select", "a tool armed from the shape slot");
  await keyOnFocus("Escape");
  expectEqual(state.tool(), "shape", "the first Escape closes the flyout, the tool stays");
  // The Escapes that follow return to Select within two, the note still selected.
  for (let more = 0; more < 2 && state.tool() !== "select"; more++) await keyOnFocus("Escape");
  expectEqual(state.tool(), "select", "the next Escapes return to Select");
  expectSameList(state.selection(), [id], "and keeps the note selected");
  await keyOnFocus("Escape");
  expectSameList(state.selection(), [], "the last clears the selection");
}

/**
 * With the menu open (Shift+F10), the board's keys are paused: H does not pick the hand. Escape
 * closes the menu, and the keys come back.
 */
export async function keysPausedInMenus(): Promise<void> {
  const state = await settledHarness();
  await clickEmpty(state);
  await keyOnFocus("F10", { shiftKey: true });
  await waitUntil(() => state.menuOpen(), "the board's menu");
  await waitUntil(
    () => document.activeElement?.closest("[role='menu']") !== null,
    "its focus",
  );
  await keyOnFocus("h");
  expectEqual(state.tool(), "select", "H in the menu is the menu's");
  await keyOnFocus("Escape");
  await waitUntil(() => !state.menuOpen(), "the menu closed");
  await keyOnFocus("h");
  expectEqual(state.tool(), "hand", "H on the board again");
  await keyOnFocus("v");
}

/**
 * Keys from other layouts: AZERTY's Ctrl and A (on the Q key) selects all; Polish AltGr+A, sent
 * as Ctrl and Alt, selects nothing; AZERTY's Shift and the 1 key fits the board.
 */
export async function otherLayouts(): Promise<void> {
  const state = await settledHarness();
  await clickEmpty(state);
  await keyOnFocus("ą", { code: "KeyA", ctrlKey: true, altKey: true });
  expectSameList(state.selection(), [], "AltGr+A selects nothing");
  await keyOnFocus("a", { code: "KeyQ", ctrlKey: true });
  expectEqual(
    state.selection().length,
    state.blocks().length,
    "AZERTY Ctrl+A selects all",
  );
  await keyOnFocus("Escape");
  await keyOnFocus("=", { code: "Equal", ctrlKey: true });
  await keyOnFocus("=", { code: "Equal", ctrlKey: true });
  await waitForSteadyCamera(() => state.camera());
  const zoomed = state.camera().zoom;
  await keyOnFocus("&", { code: "Digit1", shiftKey: true });
  await waitForSteadyCamera(() => state.camera());
  expectTrue(state.camera().zoom !== zoomed, "AZERTY Shift+1 fits the board");
}

/**
 * While a note is edited, a letter is the editor's (the tool stays) and Ctrl+= zooms the board,
 * never the page.
 */
export async function editingKeepsLetters(id: string): Promise<void> {
  const state = await settledHarness();
  await clickOnCanvas(state.canvas, expectDefined(state.blockOnScreen(id), id));
  await keyOnFocus("Enter");
  const view = await editorOf(id);
  view.focus();
  await keyOnFocus("v");
  await keyOnFocus("l");
  expectEqual(state.tool(), "select", "letters while editing are the editor's");
  expectEqual(state.edit().block, id, "the edit is still open");
  // Ctrl+= from inside the editor: the board takes it before the editor and the webview do.
  const before = state.camera().zoom;
  const zoom = new KeyboardEvent("keydown", {
    key: "=",
    code: "Equal",
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  });
  view.contentDOM.dispatchEvent(zoom);
  expectTrue(zoom.defaultPrevented, "the webview does not zoom the page");
  await waitForSteadyCamera(() => state.camera());
  expectTrue(state.camera().zoom > before, "the board zoomed in");
  await animationFrames(2);
  await pressOn(view, "Escape");
  await state.settled();
}
