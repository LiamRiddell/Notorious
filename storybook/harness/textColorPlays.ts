/// <reference lib="dom" />
/**
 * @module
 * Text colors and highlights (#211, ADR-0121), on the real board with the app's toolbar: the
 * cards draw a colored word and a highlighted run, the highlighted text reading 4.5:1 or better
 * on its highlight in the theme on screen, even on a shape filled dark blue, whose own ink is
 * white, and a run both colored and highlighted keeps its color; in an open text block one word
 * selected, the bar's Highlight opens the highlight colors, Yellow highlights the word on the
 * board with the edit still open and Ctrl+Z in the text takes it back; and with a text block and
 * a shape selected, the bar's Highlight highlights both whole texts as one change, which one
 * Ctrl+Z takes back.
 */
import { contrastRatio } from "@notorious/common";
import { HIGHLIGHT_COLORS, type TextMark } from "@notorious/model/blocks";
import { expectDefined, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { letTypingSend, pressOn, waitUntil } from "./editSteps.ts";
import { animationFrames, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { MARKED_SHAPE, MARKED_TEXT } from "./richTextFixtures.ts";
import { openEdit, pointerPress } from "./textToolbarPlays.ts";
import { toolbarControl, toolbarShown } from "./toolbarPlays.ts";

/**
 * The ratio highlighted text must reach on its highlight.
 */
const TEXT_CONTRAST = 4.5;

/**
 * A block's card once it is on screen.
 */
async function cardOf(id: string): Promise<HTMLElement> {
  const selector = `[data-block="${CSS.escape(id)}"]`;
  await waitUntil(
    () => document.querySelector(selector) instanceof HTMLElement,
    `the card of ${id}`,
  );
  return expectDefined(
    document.querySelector<HTMLElement>(selector) ?? undefined,
    id,
  );
}

/**
 * The span of a card drawing `text` with a highlight behind it.
 */
function highlighted(card: HTMLElement, text: string): HTMLElement | undefined {
  return [...card.querySelectorAll<HTMLElement>("span[style]")].find((span) =>
    span.textContent === text &&
    (span.getAttribute("style") ?? "").includes("background-color")
  );
}

/**
 * A computed CSS color as `#rrggbb`, or undefined for one that is not opaque `rgb()`.
 */
function hexOf(css: string): string | undefined {
  const match = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/.exec(
    css.trim(),
  );
  if (match === null || (match[4] !== undefined && Number(match[4]) < 1)) {
    return undefined;
  }
  const channels = [match[1], match[2], match[3]].map((part) =>
    Number(part).toString(16).padStart(2, "0")
  );
  return `#${channels.join("")}`;
}

/**
 * The contrast of a highlighted span's text on its highlight, as the theme on screen draws it.
 */
function contrastOn(span: HTMLElement): number {
  const style = getComputedStyle(span);
  const ink = expectDefined(
    hexOf(style.color),
    `the ink of ${span.textContent ?? ""}`,
  );
  const fill = expectDefined(
    hexOf(style.backgroundColor),
    `the fill of ${span.textContent ?? ""}`,
  );
  return contrastRatio(ink, fill);
}

/**
 * Someone else fills the marked shape dark blue, highlights "Strong" and "quiet" yellow, and
 * colors "quiet" red, all in one remote change.
 */
function colorMarkedShapeRemotely(state: HarnessState): void {
  // The commands run together: the fill first, then the two highlights, then the red color.
  expectTrue(
    state.remote([
      {
        command: "board.block.style",
        input: { ids: [MARKED_SHAPE], patch: { fill: "dark_blue" } },
      },
      {
        command: "board.text.format",
        input: {
          id: MARKED_SHAPE,
          from: 0,
          to: 6,
          mark: "highlight",
          value: "yellow",
        },
      },
      {
        command: "board.text.format",
        input: {
          id: MARKED_SHAPE,
          from: 11,
          to: 16,
          mark: "highlight",
          value: "yellow",
        },
      },
      {
        command: "board.text.format",
        input: {
          id: MARKED_SHAPE,
          from: 11,
          to: 16,
          mark: "color",
          value: "red",
        },
      },
    ]),
    "the shape colored",
  );
}

/**
 * The marked text block's highlight reads on the card; then, as someone else's change, the marked
 * shape is filled dark blue (its ink white), "Strong" highlighted yellow and "quiet" both red and
 * highlighted: the highlighted text still reads, and the red word stays red.
 */
export async function colorsOnTheCards(): Promise<void> {
  const state = await settledHarness();
  const text = await cardOf(MARKED_TEXT);
  const highlight = expectDefined(
    highlighted(text, "highlight"),
    "the highlighted run",
  );
  const ratio = contrastOn(highlight);
  expectTrue(
    ratio >= TEXT_CONTRAST,
    `the highlight reads ${ratio.toFixed(2)}:1`,
  );
  colorMarkedShapeRemotely(state);
  // The yellow highlight on "Strong" still reads against the dark blue fill.
  const shape = await cardOf(MARKED_SHAPE);
  await waitUntil(
    () => highlighted(shape, "Strong") !== undefined,
    "Strong highlighted",
  );
  const strong = expectDefined(highlighted(shape, "Strong"), "Strong");
  const strongRatio = contrastOn(strong);
  expectTrue(
    strongRatio >= TEXT_CONTRAST,
    `Strong reads ${strongRatio.toFixed(2)}:1`,
  );
  // The red and highlighted word is drawn in the palette's red, not the highlight's ink.
  await waitUntil(
    () => highlighted(shape, "quiet") !== undefined,
    "quiet highlighted",
  );
  const quiet = expectDefined(highlighted(shape, "quiet"), "quiet");
  const red = getComputedStyle(document.documentElement).getPropertyValue(
    "--board-color-red",
  );
  expectTrue(
    hexOf(getComputedStyle(quiet).color) === red.trim().toLowerCase(),
    `quiet drawn red, not ${getComputedStyle(quiet).color}`,
  );
}

/**
 * Whether a block holds a run of `mark` from `from` to `to` with `value`.
 */
function holdsRun(state: HarnessState, id: string, run: TextMark): boolean {
  return (state.block(id)?.marks ?? []).some((mark) =>
    mark.mark === run.mark && mark.from === run.from && mark.to === run.to &&
    mark.value === run.value
  );
}

/**
 * The swatches the open palette offers, in order.
 */
function offeredSwatches(): string[] {
  return [...document.querySelectorAll("[data-toolbar-popup] [data-swatch]")]
    .map((swatch) => swatch.getAttribute("data-swatch") ?? "");
}

/**
 * The text block's edit: "with" selected, the bar's Highlight opens the highlight colors, Yellow
 * highlights it on the board with the edit still open and the keyboard back in the text, the
 * cell showing yellow; Ctrl+Z in the text takes the highlight back off the board.
 */
export async function highlightAWordAndUndo(): Promise<void> {
  const state = await settledHarness();
  const before = JSON.stringify(state.block(MARKED_TEXT)?.marks ?? []);
  const view = await openEdit(state, MARKED_TEXT, "textBlock");
  const from = view.state.doc.toString().indexOf("with");
  view.dispatch({ selection: { anchor: from, head: from + 4 } });
  const cell = () => toolbarControl("edit.highlight.highlight");
  await waitUntil(
    () => cell().getAttribute("data-color") === "none",
    "no highlight over with",
  );
  expectTrue(pointerPress(cell()), "the press kept the keyboard");
  await waitUntil(() => offeredSwatches().length > 0, "the highlight colors");
  expectSameList(
    offeredSwatches(),
    ["none", ...HIGHLIGHT_COLORS],
    "No color, then the colors",
  );
  const yellow = '[data-toolbar-popup] [data-swatch="yellow"]';
  expectDefined(
    document.querySelector<HTMLElement>(yellow) ?? undefined,
    "Yellow",
  ).click();
  await letTypingSend();
  const run: TextMark = {
    from,
    to: from + 4,
    mark: "highlight",
    value: "yellow",
  };
  await waitUntil(
    () => holdsRun(state, MARKED_TEXT, run),
    "with highlighted yellow",
  );
  expectTrue(state.edit().phase === "editing", "the edit still open");
  await waitUntil(
    () => document.querySelector("[data-toolbar-popup]") === null,
    "palette shut",
  );
  await waitUntil(() => view.hasFocus, "the keyboard back in the text");
  await waitUntil(
    () => cell().getAttribute("data-color") === "yellow",
    "the cell shows yellow",
  );
  // Ctrl+Z in the text takes the highlight back, one step of the edit's undo.
  await pressOn(view, "z", { ctrlKey: true });
  await letTypingSend();
  await waitUntil(
    () => JSON.stringify(state.block(MARKED_TEXT)?.marks ?? []) === before,
    "the highlight taken back on the board",
  );
  expectTrue(view.state.doc.toString().includes("with"), "the text as it was");
  await pressOn(view, "Escape");
  await waitUntil(() => state.edit().phase === "idle", "the edit ended");
}

/**
 * A text block and a shape selected: the bar's Highlight, then Light green, highlights both whole
 * texts as one change; one Ctrl+Z takes both back.
 */
export async function highlightSelectedBlocks(): Promise<void> {
  const state = await settledHarness();
  const ids = [MARKED_TEXT, MARKED_SHAPE];
  const before = ids.map((id) => JSON.stringify(state.block(id)?.marks ?? []));
  state.select(ids);
  await waitUntil(
    toolbarShown,
    "the toolbar over the text block and the shape",
  );
  const cell = () => toolbarControl("text.highlight.highlight");
  await waitUntil(
    () => cell().getAttribute("data-color") === "mixed",
    "a mixed highlight",
  );
  // The palette opened with the pointer and Light green chosen: one change for both blocks.
  pointerPress(cell());
  await waitUntil(() => offeredSwatches().length > 0, "the highlight colors");
  const green = '[data-toolbar-popup] [data-swatch="light_green"]';
  expectDefined(
    document.querySelector<HTMLElement>(green) ?? undefined,
    "Light green",
  ).click();
  const whole = (id: string): TextMark => ({
    from: 0,
    to: state.block(id)?.text.length ?? 0,
    mark: "highlight",
    value: "light_green",
  });
  await waitUntil(
    () => ids.every((id) => holdsRun(state, id, whole(id))),
    "both whole texts light green",
  );
  await waitUntil(
    () => cell().getAttribute("data-color") === "light_green",
    "the cell's color",
  );
  // One Ctrl+Z on the board takes both back.
  await animationFrames(2);
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => ids.every((id, index) => JSON.stringify(state.block(id)?.marks ?? []) === before[index]),
    "one undo taking both back",
  );
}
