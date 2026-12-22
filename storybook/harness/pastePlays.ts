/// <reference lib="dom" />
/**
 * @module
 * Play steps for paste and copy in an open edit (#204, ADR-0121): HTML pasted into a sticky keeps
 * its bold and its web link and loses its script, its picture's `onerror` and its `javascript:`
 * link, with `window.alert` never called and nothing put into the page; Ctrl+Shift+V pastes the
 * same HTML as plain text; a right-to-left override pasted in shows as a named marker; a copy
 * writes HTML with the marks; a right click in the field is left to the browser's own menu; and
 * five megabytes of a web page parse and convert quickly.
 */
import type { TextMark } from "@notorious/model/blocks";
import type { EditorView } from "@codemirror/view";
import { htmlToPasted } from "../../packages/app/src/editing/pastedHtml.ts";
import { parseHtml } from "../../packages/app/src/editing/pasteEditing.ts";
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, letTypingSend, pressOn, waitUntil } from "./editSteps.ts";
import { animationFrames, doubleClickOnCanvas } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { PLAIN_STICKY } from "./richTextFixtures.ts";

/**
 * HTML as a web page puts it on the clipboard: a paragraph with a bold word and a web link, then
 * a script, a picture whose `onerror` calls `alert`, and a `javascript:` link.
 */
const HOSTILE_HTML = '<meta charset="utf-8"><p> Keep <b>bold</b> and ' +
  '<a href="https://notorious.app">link</a></p><script>alert("script")</script>' +
  '<img src="x" onerror="alert(\'picture\')"><a href="javascript:alert(\'link\')">click</a>';

/**
 * The plain text the same copy carries.
 */
const HOSTILE_TEXT = " Keep bold and link\nclick";

/**
 * Pastes a clipboard holding `plain` and `html` into a field, as the browser's paste event does.
 */
function pasteClipboard(view: EditorView, plain: string, html: string): void {
  const clipboardData = new DataTransfer();
  clipboardData.setData("text/plain", plain);
  if (html !== "") clipboardData.setData("text/html", html);
  view.contentDOM.dispatchEvent(
    new ClipboardEvent("paste", {
      clipboardData,
      bubbles: true,
      cancelable: true,
    }),
  );
}

/**
 * Opens the plain sticky with the caret at the end of its text.
 */
async function openPlainSticky(state: HarnessState): Promise<EditorView> {
  await doubleClickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(PLAIN_STICKY), PLAIN_STICKY),
  );
  const view = await editorOf(PLAIN_STICKY);
  // The edit places its caret under the pointer a frame or two after it opens; then the caret
  // goes to the end.
  await waitUntil(() => view.hasFocus, "the sticky's field focused");
  await animationFrames(3);
  view.dispatch({ selection: { anchor: view.state.doc.length } });
  return view;
}

/**
 * Checks that a value holds what `expected` holds, read as JSON.
 */
function expectSame(actual: unknown, expected: unknown, what: string): void {
  expectEqual(JSON.stringify(actual), JSON.stringify(expected), what);
}

/**
 * The runs of `mark` the sticky holds on the board.
 */
function runsOf(state: HarnessState, mark: TextMark["mark"]): TextMark[] {
  return (state.block(PLAIN_STICKY)?.marks ?? []).filter((run) => run.mark === mark);
}

/**
 * Runs `step` with `window.alert` counting its calls, and answers how many there were.
 */
async function countingAlerts(step: () => Promise<void>): Promise<number> {
  const original = globalThis.alert;
  let calls = 0;
  globalThis.alert = () => {
    calls++;
  };
  try {
    await step();
    // Long enough for a picture's error or a script to have run, had either been let in.
    await new Promise((resolve) => setTimeout(resolve, 200));
  } finally {
    globalThis.alert = original;
  }
  return calls;
}

/**
 * HTML pasted into an open sticky: "bold" bold and "link" linked on the board and in the editor,
 * the script's text, the picture and the `javascript:` link's address gone, `alert` never called.
 */
export async function pasteHtmlIntoASticky(): Promise<void> {
  const state = await settledHarness();
  const view = await openPlainSticky(state);
  const before = view.state.doc.toString();
  const scripts = document.querySelectorAll("script").length;
  // The paste, with alert counted, then the text, the runs and the page checked in turn.
  const alerts = await countingAlerts(async () => {
    pasteClipboard(view, HOSTILE_TEXT, HOSTILE_HTML);
    await letTypingSend();
  });
  expectEqual(alerts, 0, "alert calls");
  const pasted = "Keep bold and link\nclick";
  expectEqual(view.state.doc.toString(), before + pasted, "the editor's text");
  await waitUntil(
    () => state.block(PLAIN_STICKY)?.text === before + pasted,
    "the paste saved",
  );
  const at = before.length;
  expectSame(runsOf(state, "bold"), [{
    from: at + 5,
    to: at + 9,
    mark: "bold",
  }], "the bold run");
  expectSame(
    runsOf(state, "link"),
    [{
      from: at + 14,
      to: at + 18,
      mark: "link",
      value: "https://notorious.app",
    }],
    "the only link",
  );
  const bold = view.contentDOM.querySelector("[data-mark='bold']");
  expectTrue(bold?.textContent === "bold", "the editor drawing bold");
  expectTrue(
    document.querySelectorAll("script").length === scripts,
    "no script added",
  );
  expectTrue(
    document.querySelector("img[src='x']") === null,
    "no picture added",
  );
  expectTrue(state.edit().phase === "editing", "the edit still open");
}

/**
 * Ctrl+Shift+V, then the same HTML: the text lands with no marks of its own.
 */
export async function pastePlainWithCtrlShiftV(): Promise<void> {
  const state = await settledHarness();
  const view = await openPlainSticky(state);
  const before = view.state.doc.toString();
  await pressOn(view, "V", { ctrlKey: true, shiftKey: true });
  pasteClipboard(view, HOSTILE_TEXT, HOSTILE_HTML);
  await letTypingSend();
  expectEqual(
    view.state.doc.toString(),
    before + HOSTILE_TEXT,
    "the plain text pasted",
  );
  await waitUntil(
    () => state.block(PLAIN_STICKY)?.text === before + HOSTILE_TEXT,
    "the plain paste saved",
  );
  expectEqual(
    runsOf(state, "bold").length + runsOf(state, "link").length,
    0,
    "no marks",
  );
}

/**
 * A right-to-left override and a zero-width space pasted in are kept and drawn as named markers.
 */
export async function hiddenCharactersShow(): Promise<void> {
  const state = await settledHarness();
  const view = await openPlainSticky(state);
  pasteClipboard(view, " invoice\u202Efdp.exe\u200B", "");
  await animationFrames(2);
  const markers = [
    ...view.contentDOM.querySelectorAll<HTMLElement>(".cm-hidden-character"),
  ];
  expectSame(
    markers.map((marker) => marker.title),
    [
      "Hidden character: right-to-left override (U+202E)",
      "Hidden character: zero width space (U+200B)",
    ],
    "the markers' names",
  );
  expectTrue(
    view.state.doc.toString().endsWith("\u202Efdp.exe\u200B"),
    "the characters kept",
  );
}

/**
 * Copying a bold word writes it as plain text and as HTML with the mark; a right click in the
 * field is left to the browser's menu, with the edit open and the board's menu shut.
 */
export async function copyAndRightClick(): Promise<void> {
  const state = await settledHarness();
  const view = await openPlainSticky(state);
  // Make the whole text bold, then select it again so the copy takes all of it.
  const text = view.state.doc.toString();
  view.dispatch({ selection: { anchor: 0, head: text.length } });
  await pressOn(view, "b", { ctrlKey: true });
  view.dispatch({ selection: { anchor: 0, head: text.length } });
  const clipboardData = new DataTransfer();
  view.contentDOM.dispatchEvent(
    new ClipboardEvent("copy", {
      clipboardData,
      bubbles: true,
      cancelable: true,
    }),
  );
  expectEqual(clipboardData.getData("text/plain"), text, "the copied text");
  expectEqual(
    clipboardData.getData("text/html"),
    `<p><b>${text}</b></p>`,
    "the copied HTML",
  );
  // A right click must not be stopped, so the browser's menu opens, and the board's stays shut.
  const menu = new MouseEvent("contextmenu", {
    bubbles: true,
    cancelable: true,
    button: 2,
  });
  view.contentDOM.dispatchEvent(menu);
  await animationFrames(2);
  expectTrue(!menu.defaultPrevented, "the browser's own menu");
  expectTrue(
    !state.log().some((event) => event.kind === "contextMenu"),
    "no board menu",
  );
  expectTrue(state.edit().phase === "editing", "the edit still open");
}

/**
 * About five megabytes of a web page's HTML, parsed by the browser and converted, every paragraph
 * read, in well under a second even on a machine busy with other work (the fastest of three). The
 * walk's own budget, 200 ms, is held by `pastedHtml.test.ts`; this guards the browser's part.
 */
export async function fiveMegabytesConvertQuickly(): Promise<void> {
  await settledHarness();
  // Build a page of 25,000 short paragraphs with marks, a link and styled spans.
  const paragraph = (index: number) =>
    `<p style="margin:0;font-family:Arial"><span style="color:#333">Some text </span>` +
    `<b>bold ${index}</b> and <a href="https://example.com/page/${index}">a link</a>` +
    `<span style="font-style:italic"> italic words</span></p>\n`;
  const html = Array.from({ length: 25_000 }, (_, index) => paragraph(index))
    .join("");
  expectTrue(html.length > 5_000_000, `five megabytes, not ${html.length}`);
  // Time the parse and conversion three times and keep the fastest, to ride out a busy machine.
  let fastest = Number.POSITIVE_INFINITY;
  for (let run = 0; run < 3; run++) {
    const started = performance.now();
    const root = expectDefined(parseHtml(html) ?? undefined, "the parsed page");
    const pasted = htmlToPasted(root, {
      marks: ["bold", "italic", "link"],
      lists: true,
      maxLength: 5_000_000,
    });
    fastest = Math.min(fastest, performance.now() - started);
    expectTrue(
      pasted !== null && pasted.text.split("\n").length === 25_000,
      "every paragraph",
    );
    await animationFrames(1);
  }
  expectTrue(fastest < 1_000, `converted in ${fastest.toFixed(1)} ms`);
}
