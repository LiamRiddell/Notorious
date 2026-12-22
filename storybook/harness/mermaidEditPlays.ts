/// <reference lib="dom" />
/**
 * @module
 * The plays of the Mermaid diagram editing stories (#1412), with the real Mermaid behind the
 * diagram interface: Enter opens a diagram's source where it sits, beside its drawing, which
 * follows the typing; Escape ends the edit and one undo takes the whole edit back; a source
 * Mermaid cannot read says what is wrong under the source with its line and column marked, keeps
 * the last good drawing in the editor and on the board, and Go to line takes the caret there; a
 * double click far out zooms in to edit; the editor's edge is the selection outline at every zoom
 * (#1540). The hostile paths: `%%{init}%%` directives that try to loosen the security level, load
 * a sheet or a font, `click` directives with `javascript:` links,
 * a paste of several megabytes, someone else changing the source mid-edit, a diagram slow to lay
 * out, and the board refusing the typing, whose text is kept and offered back.
 */
import {
  expectDefined,
  expectEqual,
  expectNear,
  expectSameList,
  expectTrue,
} from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import {
  editorOf,
  editorOpen,
  letTypingSend,
  pasteText,
  pressOn,
  typeText,
  waitUntil,
} from "./editSteps.ts";
import { animationFrames, doubleClickOnCanvas, pressKey, waitForSteadyCamera } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * How long a play waits for Mermaid to draw, in milliseconds: the first story to draw loads it.
 */
const DRAWN_LIMIT_MS = 30_000;

/**
 * The diagram the plays edit: the flowchart.
 */
const EDITED = "diagram-flow";

/**
 * Waits until `holds`, up to DRAWN_LIMIT_MS, failing with `what` past it.
 */
async function waitLong(holds: () => boolean, what: string): Promise<void> {
  const started = performance.now();
  while (!holds()) {
    expectTrue(performance.now() - started < DRAWN_LIMIT_MS, `${what} within 30 seconds`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/**
 * The editor's drawing pane, once the editor is on screen.
 */
function drawingPane(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-mermaid-drawing]");
}

/**
 * The state the editor's drawing pane shows: none, waiting, drawn or stale.
 */
function paneState(): string {
  return drawingPane()?.dataset["mermaidDrawing"] ?? "closed";
}

/**
 * The address of the drawing the editor shows, or none.
 */
function paneDrawing(): string | null {
  return drawingPane()?.querySelector("img")?.getAttribute("src") ?? null;
}

/**
 * The words under the source saying what is wrong, or none while it draws.
 */
function problemText(): string | null {
  const strip = document.querySelector<HTMLElement>("[data-mermaid-problem]");
  return strip === null ? null : (strip.textContent ?? "");
}

/**
 * The board's text of `id`.
 */
function textOf(state: HarnessState, id: string): string {
  return expectDefined(state.block(id), `the diagram ${id}`).text;
}

/**
 * Selects `id`, presses Enter and answers its source's editor once the drawing beside it is made.
 */
async function openWithEnter(state: HarnessState, id: string) {
  state.select([id]);
  await animationFrames(2);
  await pressKey("Enter");
  const view = await editorOf(id);
  await waitLong(() => paneState() === "drawn" || paneState() === "stale", "the drawing beside it");
  return view;
}

/**
 * Replaces the whole source in the editor, as a select all and a paste of typing would.
 */
function replaceSource(view: Awaited<ReturnType<typeof editorOf>>, source: string): void {
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: source },
    userEvent: "input.type",
  });
}

/**
 * Enter opens the source beside its drawing; typing a new step redraws it once typing rests; the
 * board holds the typing; Escape ends the edit, and one undo takes the whole edit back.
 */
export async function sourceEditedInPlace(): Promise<void> {
  const state = await settledHarness();
  const before = textOf(state, EDITED);
  const view = await openWithEnter(state, EDITED);
  expectTrue(document.querySelector("[data-mermaid-editor] .cm-lineNumbers") !== null, "numbered");
  const first = paneDrawing();
  view.dispatch({ selection: { anchor: view.state.doc.length } });
  for (const key of "\n  ship --> done[Done]") typeText(view, key);
  await letTypingSend();
  await waitLong(() => paneDrawing() !== first && paneState() === "drawn", "the new drawing");
  expectEqual(textOf(state, EDITED), `${before}\n  ship --> done[Done]`, "the board holds it");
  await pressOn(view, "Escape");
  await waitUntil(() => !editorOpen(EDITED), "the edit ended");
  // The board shows the new source's drawing once the edit lets go of it.
  await waitLong(
    () => document.querySelector(`[data-block="${EDITED}"] [data-mermaid-card='ready']`) !== null,
    "the card drawn again",
  );
  await pressKey("z", { ctrlKey: true });
  await waitUntil(() => textOf(state, EDITED) === before, "one undo takes the edit back");
}

/**
 * A line Mermaid cannot read: its words under the source with the line and column, the line
 * marked in the source, the last good drawing kept dimmed in the editor and on the board; Go to
 * line puts the caret on it; mending it draws again and clears the words.
 */
export async function problemsByLine(): Promise<void> {
  const state = await settledHarness();
  const view = await openWithEnter(state, EDITED);
  const good = paneDrawing();
  view.dispatch({ selection: { anchor: view.state.doc.length } });
  typeText(view, "\n  ship -->");
  await waitLong(() => problemText() !== null, "the problem said");
  const lines = view.state.doc.lines;
  expectTrue(problemText()?.includes(`Line ${lines}`) === true, `line ${lines} named`);
  expectTrue(document.querySelector(".notorious-mermaid-problem-line") !== null, "line marked");
  expectSameList([paneState(), paneDrawing()], ["stale", good], "the last good drawing kept");
  // Go to line: the caret on the line named, the keyboard back in the source.
  view.dispatch({ selection: { anchor: 0 } });
  expectDefined(
    document.querySelector<HTMLElement>("[data-mermaid-go]") ?? undefined,
    "Go to line",
  ).click();
  await animationFrames(2);
  expectEqual(view.state.doc.lineAt(view.state.selection.main.head).number, lines, "caret moved");
  expectTrue(view.hasFocus, "the keyboard back in the source");
  // On the board too: the card keeps its last good drawing with a note.
  await letTypingSend();
  await pressOn(view, "Escape");
  await waitLong(
    () => document.querySelector(`[data-block="${EDITED}"] [data-mermaid-card='stale']`) !== null,
    "the card keeping its last good drawing",
  );
  // Mended, it draws again and the words go.
  const again = await openWithEnter(state, EDITED);
  again.dispatch({ selection: { anchor: again.state.doc.length } });
  typeText(again, " ok[OK]");
  await waitLong(() => problemText() === null && paneState() === "drawn", "drawn again");
  await pressOn(again, "Escape");
}

/**
 * A double click on a diagram far out zooms in so its source can be read, and opens it.
 */
export async function editedFarOut(): Promise<void> {
  const state = await settledHarness();
  // Far out, with the flowchart in the middle of the canvas, clear of the rail.
  const box = expectDefined(state.block(EDITED), "the flowchart");
  const zoom = 0.2;
  state.setCamera({
    x: box.x + box.w / 2 - state.canvas.clientWidth / zoom / 2,
    y: box.y + box.h / 2 - state.canvas.clientHeight / zoom / 2,
    zoom,
  });
  await waitForSteadyCamera(() => state.camera());
  // The press lands in the middle of the drawn diagram. `blockOnScreen` is the middle of the
  // block's grip, which takes in the header's band above it, so at 20% it is 4 px inside the top
  // edge, where a double click is the resize handle's, not an edit.
  const drawn = expectDefined(state.blockBounds(EDITED), "the flowchart drawn");
  await doubleClickOnCanvas(state.canvas, {
    x: drawn.x + drawn.w / 2,
    y: drawn.y + drawn.h / 2,
  });
  const view = await editorOf(EDITED);
  await waitForSteadyCamera(() => state.camera());
  expectTrue(state.camera().zoom > 0.2, "zoomed in to read the source");
  await pressOn(view, "Escape");
  // The picture is taken once the view has come to rest after the edit.
  await waitUntil(() => !editorOpen(EDITED), "the edit ended");
  await waitForSteadyCamera(() => state.camera());
  await animationFrames(3);
}

/**
 * Waits until the editor has drawn the source it holds now: a new drawing, or a problem, with
 * nothing typed since waiting to be drawn.
 */
async function settledDrawing(before: string | null, what: string): Promise<void> {
  await waitLong(() => {
    const pane = drawingPane();
    if (pane === null || pane.dataset["waiting"] !== undefined) return false;
    return problemText() !== null || (paneState() === "drawn" && paneDrawing() !== before);
  }, what);
}

/**
 * Directives that try to loosen Mermaid or reach outside, and `javascript:` click links: drawn
 * with the locked settings or refused, never run, never loading anything from outside.
 */
export async function hostileDirectives(): Promise<void> {
  const state = await settledHarness();
  // Anything run or loaded is caught: an alert, and every address the page fetches.
  const alerted: unknown[] = [];
  const alert = globalThis.alert;
  globalThis.alert = (message?: unknown) => void alerted.push(message);
  const before = new Set(performance.getEntriesByType("resource").map((entry) => entry.name));
  try {
    const view = await openWithEnter(state, EDITED);
    // A directive asking for the loose level, a sheet, a font and a picture from outside: the
    // locked settings are dropped and the diagram is drawn.
    const directive = '%%{init: {"securityLevel": "loose", "startOnLoad": true, ' +
      '"themeCSS": "@import url(https://example.com/sheet.css);", ' +
      '"fontFamily": "x; } @font-face { font-family: y; src: url(https://example.com/f.woff) } {", ' +
      '"themeVariables": {"background": "url(https://example.com/b.png)"}}}%%';
    const first = paneDrawing();
    replaceSource(view, `${directive}\nflowchart LR\n  a[Start] --> b[End]`);
    await settledDrawing(first, "the directive's diagram drawn");
    expectSameList([problemText(), paneState()], [null, "drawn"], "drawn with the settings locked");
    // Click directives with script links: drawn without them, or refused whole.
    const second = paneDrawing();
    replaceSource(
      view,
      'flowchart LR\n  a --> b\n  click a "javascript:alert(1)"\n  click b href "javascript:alert(2)"',
    );
    await settledDrawing(second, "the linked diagram drawn or refused");
    await new Promise((resolve) => setTimeout(resolve, 300));
    const reached = performance.getEntriesByType("resource").map((entry) => entry.name)
      .filter((name) => !before.has(name) && name.includes("example.com"));
    expectSameList(reached, [], "nothing loaded from outside");
    expectEqual(document.querySelectorAll("[href^='javascript:']").length, 0, "no script link");
    expectEqual(alerted.length, 0, "nothing ran");
    await pressOn(view, "Escape");
  } finally {
    globalThis.alert = alert;
  }
}

/**
 * A paste of several megabytes is refused by name with the source kept; someone else's change
 * mid-edit lands beside the typing; a diagram slow to lay out keeps every key typed into it.
 */
export async function hostileSizesAndWriters(): Promise<void> {
  const state = await settledHarness();
  const before = textOf(state, EDITED);
  const view = await openWithEnter(state, EDITED);
  view.dispatch({ selection: { anchor: view.state.doc.length } });
  pasteText(view, `\n${"  a --> b\n".repeat(400_000)}`);
  await animationFrames(2);
  expectEqual(view.state.doc.toString(), before, "the source kept as it was");
  expectTrue(state.log().some((event) => event.kind === "say"), "the refusal said");
  // Someone else adds a comment at the top while the person types at the end.
  typeText(view, "\n  ship --> done");
  await letTypingSend();
  state.remote([{
    command: "board.text.insert",
    input: { id: EDITED, at: 0, text: "%% theirs\n" },
  }]);
  typeText(view, "[Done]");
  await letTypingSend();
  const both = `%% theirs\n${before}\n  ship --> done[Done]`;
  expectSameList([view.state.doc.toString(), textOf(state, EDITED)], [both, both], "both landed");
  // A diagram of 300 lines between shapes: every key lands while it is laid out.
  const slow = Array.from({ length: 300 }, (_, at) => `  n${at} --> n${(at * 7 + 3) % 300}`);
  replaceSource(view, `flowchart TD\n${slow.join("\n")}`);
  await waitLong(() => paneState() === "drawn", "the big diagram drawn");
  for (const key of "\n  extra --> n1") typeText(view, key);
  await letTypingSend();
  expectTrue(textOf(state, EDITED).endsWith("\n  extra --> n1"), "every key on the board");
  await pressOn(view, "Escape");
}

/**
 * The diagram locked by someone else mid-edit: the board refuses the typing, and the text is kept
 * and offered back with Edit again, which opens the source on it.
 */
export async function refusedTypingKept(): Promise<void> {
  const state = await settledHarness();
  const view = await openWithEnter(state, EDITED);
  view.dispatch({ selection: { anchor: view.state.doc.length } });
  typeText(view, "\n  kept --> mine");
  state.remote([{ command: "board.block.lock", input: { ids: [EDITED] } }], "Sam");
  await waitUntil(() => state.block(EDITED)?.locked === true, "the lock arrived");
  if (editorOpen(EDITED)) {
    typeText(view, "[Mine]");
    await pressOn(view, "Escape");
  }
  await waitUntil(() => state.lastAction() !== null, "the text offered back");
  const action = expectDefined(state.lastAction() ?? undefined, "Edit again");
  expectEqual(action.label, "Edit again", "the action offered");
  state.remote([{ command: "board.block.unlock", input: { ids: [EDITED] } }], "Sam");
  await waitUntil(() => state.block(EDITED)?.locked === false, "the unlock arrived");
  action.run();
  const reopened = await editorOf(EDITED);
  expectTrue(reopened.state.doc.toString().includes("kept --> mine"), "the typing offered back");
  await pressOn(reopened, "Escape");
}

/**
 * The color `token` resolves to on the page now, as the browser writes a computed color.
 */
function tokenColor(token: string): string {
  const probe = document.createElement("span");
  probe.style.color = `var(${token})`;
  document.body.append(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color;
}

/**
 * Checks the editor's edge is the block's own bounds on the canvas, as the scene outlines it, on
 * all four sides, within a pixel.
 */
function expectEditorOnBounds(state: HarnessState, what: string): void {
  const bounds = expectDefined(state.blockBounds(EDITED), `${what}: the outline`);
  const frame = expectDefined(
    document.querySelector<HTMLElement>("[data-mermaid-editor]") ?? undefined,
    `${what}: the editor`,
  ).getBoundingClientRect();
  const canvas = state.canvas.getBoundingClientRect();
  expectNear(frame.left - canvas.left, bounds.x, 1, `${what}: left`);
  expectNear(frame.top - canvas.top, bounds.y, 1, `${what}: top`);
  expectNear(frame.right - canvas.left, bounds.x + bounds.w, 1, `${what}: right`);
  expectNear(frame.bottom - canvas.top, bounds.y + bounds.h, 1, `${what}: bottom`);
}

/**
 * The editor open on a diagram smaller than its least room, for its picture in both themes
 * (#1540): its edge is the selection outline on all four sides at the zoom it opened at and at
 * twice and half that, its panes laid out larger and scaled into it; the source holding the
 * keyboard is the pane marked, its gutter edged in the outline's color.
 */
export async function editorInItsBounds(): Promise<void> {
  const state = await settledHarness();
  const view = await openWithEnter(state, EDITED);
  await waitForSteadyCamera(() => state.camera());
  await animationFrames(2);
  expectEditorOnBounds(state, "opened");
  // Nearer and further out, the editor still on the outline, then back for the picture.
  const opened = state.camera();
  for (const zoom of [opened.zoom * 2, opened.zoom / 2]) {
    state.setCamera({ ...opened, zoom });
    await waitForSteadyCamera(() => state.camera());
    await animationFrames(2);
    expectEditorOnBounds(state, `at ${Math.round(zoom * 100)}%`);
  }
  // The picture: the diagram in the middle of the canvas at the zoom it opened at, clear of the rail.
  const box = expectDefined(state.block(EDITED), "the flowchart");
  state.setCamera({
    x: box.x + box.w / 2 - state.canvas.clientWidth / opened.zoom / 2,
    y: box.y + box.h / 2 - state.canvas.clientHeight / opened.zoom / 2,
    zoom: opened.zoom,
  });
  await waitForSteadyCamera(() => state.camera());
  await animationFrames(2);
  expectEditorOnBounds(state, "in the middle");
  // The source holding the keyboard is marked: its gutter edged in the outline's color.
  view.focus();
  await animationFrames(2);
  expectTrue(view.hasFocus, "the source holds the keyboard");
  const gutter = expectDefined(
    document.querySelector<HTMLElement>("[data-mermaid-pane='source'] .cm-gutters") ?? undefined,
    "the source's gutter",
  );
  expectEqual(
    getComputedStyle(gutter).borderRightColor,
    tokenColor("--selection"),
    "the pane edited marked in the outline's color",
  );
  expectTrue(editorOpen(EDITED), "the editor stays open");
}

/**
 * The editor left open on a source with a problem, for its picture: the source with its lines
 * numbered and colored, the problem's line marked, the last good drawing dimmed beside it, and the
 * words under both.
 */
export async function editorShowsProblem(): Promise<void> {
  const state = await settledHarness();
  const view = await openWithEnter(state, EDITED);
  view.dispatch({ selection: { anchor: view.state.doc.length } });
  typeText(view, "\n  ship -->");
  await waitLong(() => problemText() !== null && paneState() === "stale", "the problem said");
  expectTrue(editorOpen(EDITED), "the editor stays open");
}
