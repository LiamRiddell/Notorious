/// <reference lib="dom" />
/**
 * @module
 * Play steps for rich text (#170, ADR-0121): the cards draw their marks; in an open sticky, Ctrl+B
 * over a word makes it bold and Ctrl+Shift+X over another strikes it through, the edit staying
 * open and the board holding exactly those runs; and Ctrl+B with two stickies selected bolds both
 * whole texts as one change, which one Ctrl+Z takes back; and Ctrl+click on a card's link opens it
 * and selects nothing, while a plain click there selects the card as before.
 */
import type { TextMark } from "@notorious/model/blocks";
import { expectDefined, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, letTypingSend, pressOn, waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, doubleClickOnCanvas, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import {
  EMPTY_TEXT,
  LISTED_NOTE,
  LISTED_TEXT,
  MARKED_SHAPE,
  MARKED_STICKY,
  MARKED_TEXT,
  PLAIN_STICKY,
  PLAIN_STICKY_TWO,
} from "./richTextFixtures.ts";
import { typeText } from "./editSteps.ts";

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
    `the card of ${id}`,
  );
}

/**
 * The text of the spans in a card drawn with `style`, in order, read with no spaces in the style
 * as the browser writes it.
 */
function styled(card: HTMLElement, style: string): string[] {
  return [...card.querySelectorAll<HTMLElement>("span[style]")]
    .filter((span) => (span.getAttribute("style") ?? "").replaceAll(" ", "").includes(style))
    .map((span) => span.textContent ?? "");
}

/**
 * Whether a block holds exactly `marks`.
 */
function holds(
  state: HarnessState,
  id: string,
  marks: readonly TextMark[],
): boolean {
  return JSON.stringify(state.block(id)?.marks ?? []) === JSON.stringify(marks);
}

/**
 * The marked sticky, text block and shape draw their marks on their cards, each as a span of its
 * own text, and a link carries its address as its tooltip.
 */
export async function marksOnTheCards(): Promise<void> {
  await settledHarness();
  // The sticky's marks, and its link's address as the tooltip.
  const sticky = await cardOf(MARKED_STICKY);
  expectTrue(
    styled(sticky, "font-weight:700").includes("Bold"),
    "the sticky's bold word",
  );
  expectTrue(
    styled(sticky, "font-style:italic").includes("italic"),
    "the sticky's italic word",
  );
  expectTrue(
    styled(sticky, "line-through").includes("struck"),
    "the sticky's struck word",
  );
  const link = sticky.querySelector<HTMLElement>("[data-link]");
  expectTrue(
    link?.getAttribute("title") === "https://notorious.app",
    "the link's address shown",
  );
  const text = await cardOf(MARKED_TEXT);
  expectTrue(
    styled(text, "font-weight:700").includes("heading"),
    "the text block's bold heading",
  );
  expectTrue(
    styled(text, "color:var(--board-color-red)").includes("red"),
    "the red word",
  );
  expectTrue(
    styled(text, "background-color").includes("highlight"),
    "the highlight",
  );
  const shape = await cardOf(MARKED_SHAPE);
  expectTrue(
    styled(shape, "font-weight:700").includes("Strong"),
    "the shape's bold word",
  );
}

/**
 * In an open sticky, Ctrl+B over "world" makes it bold and Ctrl+Shift+X over "hello" strikes it,
 * each sent to the board as it happens with the edit still open; Escape leaves it with the card
 * drawing both.
 */
export async function boldAndStrikeWhileEditing(): Promise<void> {
  const state = await settledHarness();
  await doubleClickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(PLAIN_STICKY), PLAIN_STICKY),
  );
  const view = await editorOf(PLAIN_STICKY);
  // "world" chosen, then Ctrl+B.
  view.dispatch({ selection: { anchor: 6, head: 11 } });
  await pressOn(view, "b", { ctrlKey: true });
  await letTypingSend();
  await waitUntil(
    () => holds(state, PLAIN_STICKY, [{ from: 6, to: 11, mark: "bold" }]),
    "world bold on the board",
  );
  // "hello" chosen, then Ctrl+Shift+X.
  view.dispatch({ selection: { anchor: 0, head: 5 } });
  await pressOn(view, "X", { ctrlKey: true, shiftKey: true });
  await letTypingSend();
  await waitUntil(
    () =>
      holds(state, PLAIN_STICKY, [
        { from: 0, to: 5, mark: "strike" },
        { from: 6, to: 11, mark: "bold" },
      ]),
    "hello struck through on the board",
  );
  expectTrue(
    state.edit().phase === "editing",
    "the edit still open after the keys",
  );
  const bold = view.contentDOM.querySelector("[data-mark='bold']");
  expectTrue(bold?.textContent === "world", "the editor drawing world bold");
  // Left, the card draws what the editor drew.
  await pressOn(view, "Escape");
  await waitUntil(() => state.edit().phase === "idle", "the edit ended");
  await animationFrames(2);
  const card = await cardOf(PLAIN_STICKY);
  await waitUntil(
    () => styled(card, "font-weight:700").includes("world"),
    "the card drawing world bold",
  );
}

/**
 * With two stickies selected, Ctrl+B bolds both whole texts as one change; Ctrl+Z takes both back.
 */
export async function boldSelectedStickies(): Promise<void> {
  const state = await settledHarness();
  state.select([PLAIN_STICKY, PLAIN_STICKY_TWO]);
  await animationFrames(2);
  await pressKey("b", { ctrlKey: true });
  const whole = (
    id: string,
  ) => [{
    from: 0,
    to: state.block(id)?.text.length ?? 0,
    mark: "bold" as const,
  }];
  await waitUntil(
    () =>
      holds(state, PLAIN_STICKY, whole(PLAIN_STICKY)) &&
      holds(state, PLAIN_STICKY_TWO, whole(PLAIN_STICKY_TWO)),
    "both stickies bold",
  );
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => holds(state, PLAIN_STICKY, []) && holds(state, PLAIN_STICKY_TWO, []),
    "one undo taking both back",
  );
}

/**
 * The middle of a card's first link, as a point of the canvas.
 */
async function linkPoint(
  state: HarnessState,
  id: string,
): Promise<{ x: number; y: number }> {
  const card = await cardOf(id);
  const link = expectDefined(
    card.querySelector<HTMLElement>("[data-link]") ?? undefined,
    `the link on ${id}`,
  );
  const rect = expectDefined(
    link.getClientRects()[0],
    "where the link is drawn",
  );
  const box = state.canvas.getBoundingClientRect();
  return {
    x: (rect.left + rect.right) / 2 - box.left,
    y: (rect.top + rect.bottom) / 2 - box.top,
  };
}

/**
 * Ctrl+click on the sticky's link asks about its site, then opens its address, and leaves the
 * selection as it was; a plain
 * click on the same place selects the sticky and opens nothing; Ctrl+click on the sticky's plain
 * words adds it to the selection as on any block, opening nothing.
 */
export async function ctrlClickOpensLink(): Promise<void> {
  const state = await settledHarness();
  // Ctrl+click on the link: opened, nothing selected.
  const at = await linkPoint(state, MARKED_STICKY);
  await clickOnCanvas(state.canvas, at, { ctrlKey: true });
  // The first link to a site asks first, as a block's link does; Open opens it.
  await waitUntil(
    () => document.querySelector("[data-link-address]") !== null,
    "the question",
  );
  const open = [...document.querySelectorAll("button")].find((button) =>
    button.textContent === "Open"
  );
  expectDefined(open, "the Open button").click();
  await waitUntil(() => state.openedLinks().length === 1, "the link opened");
  // The link's own address, as the link rule writes it.
  expectTrue(
    (state.openedLinks()[0] ?? "").startsWith("https://notorious.app"),
    "the link's own address opened",
  );
  expectTrue(
    state.selection().length === 0,
    "nothing selected by the Ctrl+click",
  );
  // A plain click on the same place selects the sticky as before.
  await clickOnCanvas(state.canvas, at);
  await waitUntil(
    () => state.selection().includes(MARKED_STICKY),
    "the sticky selected",
  );
  expectTrue(state.openedLinks().length === 1, "a plain click opening nothing");
  state.select([]);
  await animationFrames(2);
  const sticky = await cardOf(MARKED_STICKY);
  const box = sticky.getBoundingClientRect();
  const canvas = state.canvas.getBoundingClientRect();
  const plain = {
    x: box.left + 12 - canvas.left,
    y: box.bottom - 12 - canvas.top,
  };
  await clickOnCanvas(state.canvas, plain, { ctrlKey: true });
  await waitUntil(
    () => state.selection().includes(MARKED_STICKY),
    "Ctrl+click selecting it",
  );
  expectTrue(
    state.openedLinks().length === 1,
    "Ctrl+click off the link opening nothing",
  );
}

/**
 * The lists on the cards: the text block's bullets, its indented bullet and its numbers, and the
 * note's bullets drawn while its text stays Markdown.
 */
export async function listsOnTheCards(): Promise<void> {
  await settledHarness();
  const text = await cardOf(LISTED_TEXT);
  expectTrue(
    text.querySelectorAll("[data-list='bullet']").length === 3,
    "three bullets",
  );
  expectTrue(
    text.querySelectorAll("[data-list='ordered']").length === 2,
    "two numbers",
  );
  expectTrue((text.textContent ?? "").includes("2."), "the second number");
  const note = await cardOf(LISTED_NOTE);
  expectTrue((note.textContent ?? "").includes("\u2022"), "the note's bullets");
  expectTrue(
    !(note.textContent ?? "").includes("- milk"),
    "the note's dash drawn as a bullet",
  );
}

/**
 * In the empty text block, Ctrl+Shift+8 makes a bulleted item, Enter after "Passport" starts the
 * next one, Tab indents it, and the board holds those lines while the editor draws both bullets.
 */
export async function typingAListInATextBlock(): Promise<void> {
  const state = await settledHarness();
  await doubleClickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(EMPTY_TEXT), EMPTY_TEXT),
  );
  const view = await editorOf(EMPTY_TEXT);
  // Ctrl+Shift+8 makes the line an item, typed into; Enter starts the next, Tab indents it.
  await pressOn(view, "8", { ctrlKey: true, shiftKey: true });
  typeText(view, "Passport");
  await pressOn(view, "Enter");
  typeText(view, "Visa");
  await pressOn(view, "Tab");
  await letTypingSend();
  await waitUntil(
    () =>
      JSON.stringify(state.block(EMPTY_TEXT)?.lines ?? []) ===
        JSON.stringify([{ line: 0, list: "bullet" }, {
          line: 1,
          list: "bullet",
          indent: 1,
        }]),
    "the two items on the board",
  );
  expectTrue(
    state.block(EMPTY_TEXT)?.text === "Passport\nVisa",
    "the items' text",
  );
  const markers = [
    ...view.contentDOM.querySelectorAll(".cm-list-item[data-marker]"),
  ];
  expectTrue(markers.length === 2, "two bullets drawn in the editor");
}

/**
 * In the note, Enter after "- eggs" starts "- ", and Enter on that empty item ends the list; the
 * note's text stays Markdown.
 */
export async function typingAListInANote(): Promise<void> {
  const state = await settledHarness();
  await doubleClickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(LISTED_NOTE), LISTED_NOTE),
  );
  const view = await editorOf(LISTED_NOTE);
  const end = view.state.doc.line(3).to;
  view.dispatch({ selection: { anchor: end } });
  await pressOn(view, "Enter");
  typeText(view, "butter");
  await pressOn(view, "Enter");
  await pressOn(view, "Enter");
  await letTypingSend();
  await waitUntil(
    () =>
      (state.block(LISTED_NOTE)?.text ?? "").startsWith(
        "- milk\n  - oat\n- eggs\n- butter\n\n1.",
      ),
    "the note's Markdown list on the board",
  );
  const bullets = view.contentDOM.querySelectorAll(".cm-markdown-bullet");
  expectTrue(bullets.length >= 4, "bullets drawn over the dashes");
}
