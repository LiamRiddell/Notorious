/// <reference lib="dom" />
/**
 * @module
 * Items drawn by the canvas renderer (docs/architecture/dev-feedback.md, Canvas items). The board
 * draws every block and connector as pixels, so a click on one reaches the canvas element and
 * nothing more. The app answers a read only question about what is at a place or where an item
 * is (`packages/app/src/boardInspection.ts`, a pair of document events that name no tool), and this
 * module turns the answer into a comment's capture: the item's id, kind, box on the board and on
 * screen, and the words that name it. Every answer is read through a schema before it is used, so
 * a page that answers badly, or an app that has no board open, costs only the canvas pick.
 */
import { boolean, check, fieldsOf, number, object, optional, text } from "@notorious/validation";
import { CANVAS_ITEM_ID_PATTERN, type FeedbackCapture, type FeedbackView } from "../schema.ts";
import { captureElement } from "./capture.ts";
import type { Rectangle } from "./placement.ts";
import { shortText } from "./describe.ts";

/**
 * The event that asks the board what is at a place or where an item is. The same name as
 * `BOARD_INSPECT_EVENT` in the app (a test holds them equal).
 */
export const BOARD_INSPECT_EVENT = "notorious:board-inspect";

/**
 * The event the page sends when the camera moved or the board's items changed. The same name as
 * `BOARD_MOVED_EVENT` in the app.
 */
export const BOARD_MOVED_EVENT = "notorious:board-moved";

/**
 * One item as the board answers, read through `answerSchema`.
 */
export type CanvasItem = NonNullable<FeedbackCapture["item"]> & { readonly visible: boolean };

const pixels = number({ min: -1_000_000, max: 1_000_000 });
const box = object({ x: pixels, y: pixels, width: pixels, height: pixels });
const itemId = text({ min: 1, max: 100, pattern: CANVAS_ITEM_ID_PATTERN });

/**
 * What the app answers. The reading is exact on what it needs and ignores what it does not, and
 * the id and kind have the same shapes the store holds, so a hostile id never gets further.
 */
const answerSchema = fieldsOf({
  id: itemId,
  boardId: optional(itemId),
  type: text({ min: 1, max: 60, pattern: /^[A-Za-z][A-Za-z0-9_-]*$/ }),
  board: box,
  screen: box,
  zoom: number({ min: 0, max: 100_000 }),
  visible: boolean(),
  title: text({ max: 2_000 }),
  text: text({ max: 2_000 }),
  parent: optional(text({ min: 1, max: 100, pattern: CANVAS_ITEM_ID_PATTERN })),
  locked: boolean(),
  collapsed: boolean(),
});

/**
 * The words the capture keeps of an item's title or text.
 */
const WORDS_LIMIT = 200;

/**
 * Asks the board, and reads what it answers: the item, or null for none, a refusal or an answer
 * that does not read.
 */
function ask(
  page: EventTarget,
  request: { at: { x: number; y: number } } | { id: string },
): CanvasItem | null {
  const detail: { answer: unknown } & typeof request = { ...request, answer: null };
  page.dispatchEvent(new CustomEvent(BOARD_INSPECT_EVENT, { detail }));
  const answered: unknown = detail.answer;
  if (answered === null || typeof answered !== "object") return null;
  // A null parent means no parent, and the schema leaves that field out instead.
  const prepared = Object.fromEntries(
    Object.entries(answered).filter(([name, value]) =>
      !(name === "parent" && value === null) &&
      // A board id that is not a plain id is left out; the item is still worth a comment.
      !(name === "boardId" && !(typeof value === "string" && CANVAS_ITEM_ID_PATTERN.test(value)))
    ),
  );
  const read = check(answerSchema, prepared, "board answer");
  if (!read.ok) return null;
  const item = read.value;
  return {
    ...item,
    title: shortText(item.title, WORDS_LIMIT),
    text: shortText(item.text, WORDS_LIMIT),
  };
}

/**
 * The item drawn at a place in the window, or null: nothing is there, no board is open, or the
 * page does not answer.
 */
export function inspectAt(
  page: EventTarget,
  point: { readonly x: number; readonly y: number },
): CanvasItem | null {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
  return ask(page, { at: { x: point.x, y: point.y } });
}

/**
 * The item with this id as the board has it now, or null when it is gone (deleted since the
 * comment) or the board is not open.
 */
export function inspectItem(page: EventTarget, id: string): CanvasItem | null {
  return CANVAS_ITEM_ID_PATTERN.test(id) ? ask(page, { id }) : null;
}

/**
 * Whether an element is the board's drawing surface, the only element a canvas item can be
 * under. A page element that is not a canvas is captured as an element, as before.
 */
export function isCanvasElement(element: Element | null): element is HTMLCanvasElement {
  return element !== null && element.tagName.toLowerCase() === "canvas";
}

/**
 * The name an item shows in a thread: its kind and the words that name it.
 */
export function itemName(
  item: { readonly type: string; readonly title: string; readonly text: string },
): string {
  const words = item.title !== "" ? item.title : item.text;
  return words === "" ? item.type : `${item.type} ${shortText(words, 40)}`;
}

/**
 * The words on a canvas item's chip, or null for a comment on a page element.
 */
export function itemLabel(view: FeedbackView): string | null {
  const item = view.capture?.item;
  return item === undefined ? null : itemName(item);
}

/**
 * Takes a comment's capture from an item on the canvas: the page, the theme and the window as
 * for any element, the canvas as the element, and the item's own facts with its place on screen
 * as the box, so the pin and the outline follow the item and not the whole canvas.
 */
export function captureCanvasItem(
  canvas: Element,
  item: CanvasItem,
  pointer: { readonly x: number; readonly y: number },
  comment: string,
  now: Date = new Date(),
): FeedbackCapture {
  const base = captureElement(canvas, pointer, comment, now);
  return {
    ...base,
    element: {
      ...base.element,
      name: shortText(itemName(item), 200),
      snippet: shortText(item.title !== "" ? item.title : item.text, WORDS_LIMIT),
      box: item.screen,
    },
    item: factsOf(item),
  };
}

/**
 * The facts a capture keeps of an item: all of them but whether it was on screen, which the pins
 * ask again each time.
 */
function factsOf(item: CanvasItem): NonNullable<FeedbackCapture["item"]> {
  return {
    id: item.id,
    ...(item.boardId === undefined ? {} : { boardId: item.boardId }),
    type: item.type,
    board: item.board,
    screen: item.screen,
    zoom: item.zoom,
    title: item.title,
    text: item.text,
    ...(item.parent === undefined ? {} : { parent: item.parent }),
    locked: item.locked,
    collapsed: item.collapsed,
  };
}

/**
 * Where a thread's canvas item is now, or null when it is not a canvas thread, the item is gone or
 * the board is not open. The pins read it on every pass, so it asks the board for one id only.
 */
export function placeOfItem(page: EventTarget, view: FeedbackView): CanvasItem | null {
  const item = view.capture?.item;
  return item === undefined ? null : inspectItem(page, item.id);
}

/**
 * What an outline needs: a box in window pixels and the words on its tag.
 */
export interface Outline {
  readonly box: Rectangle;
  readonly label: string;
}

/**
 * Puts the highlight element over a box in window pixels.
 */
export function placeBox(element: HTMLElement, box: Rectangle): void {
  Object.assign(element.style, {
    left: `${box.x}px`,
    top: `${box.y}px`,
    width: `${box.width}px`,
    height: `${box.height}px`,
  });
}

/**
 * Shows the highlight over the outline's box and its tag, with the words, just above it. Null hides both.
 */
export function drawOutline(
  highlight: HTMLElement,
  tag: HTMLElement,
  outline: Outline | null,
): void {
  if (outline === null) {
    highlight.hidden = true;
    tag.hidden = true;
    return;
  }
  const { box, label } = outline;
  placeBox(highlight, box);
  tag.textContent = label;
  Object.assign(tag.style, {
    left: `${Math.max(0, box.x)}px`,
    top: `${Math.max(0, box.y - 20)}px`,
  });
  highlight.hidden = false;
  tag.hidden = false;
}

/**
 * What to outline under the pointer: the item the board draws there when the element is the board's
 * canvas (the board answers from its own rectangles), else the element's own box and tag.
 */
export function outlineOf(
  page: EventTarget,
  element: Element,
  pointer: { readonly x: number; readonly y: number } | undefined,
): Outline {
  const item = pointer !== undefined && isCanvasElement(element) ? inspectAt(page, pointer) : null;
  if (item !== null) {
    return { box: item.screen, label: itemName(item) };
  }
  return {
    box: element.getBoundingClientRect(),
    label: `${element.tagName.toLowerCase()}${element.id === "" ? "" : `#${element.id}`}`,
  };
}

/**
 * Takes a comment's capture at a click: the item the board draws there when the element is its
 * canvas and the board names one, else the element as for any click.
 */
export function captureAt(
  page: EventTarget,
  element: Element,
  click: { readonly clientX: number; readonly clientY: number },
  comment: string,
): FeedbackCapture {
  const pointer = { x: click.clientX, y: click.clientY };
  const item = isCanvasElement(element) ? inspectAt(page, pointer) : null;
  return item === null
    ? captureElement(element, pointer, comment)
    : captureCanvasItem(element, item, pointer, comment);
}

/**
 * True when the click lands on an item the board draws, which is a pick of its own and never an
 * extra pick. It reads no style and no markup.
 */
export function isItemAt(
  page: EventTarget,
  element: Element,
  click: { readonly clientX: number; readonly clientY: number },
): boolean {
  return isCanvasElement(element) &&
    inspectAt(page, { x: click.clientX, y: click.clientY }) !== null;
}

/**
 * The words above the comment box: the tag and selector of an element, or the name and id of an item.
 */
export function aboutOf(capture: FeedbackCapture): string {
  const item = capture.item;
  const others = capture.more === undefined ? "" : `  +${capture.more.length} more`;
  return item === undefined
    ? `${capture.element.tag}  ${capture.element.selector}${others}`
    : `${itemName(item)}  ${item.id}`;
}

/**
 * What the words above a comment box or a design card hold: a short human label, and the exact
 * path a tool can find the thing by. The path is kept for a hover and a details row, never the
 * headline.
 */
export interface AboutWords {
  readonly label: string;
  readonly detail: string;
}

/**
 * The words that name what was picked: the component (or the role, or the tag) and its words, as
 * "Button · Get started", and the selector path (or the item's id) as the detail. Nothing here is
 * longer than a line of the card; the words come from the capture, which already cut them.
 */
export function aboutWordsOf(capture: FeedbackCapture): AboutWords {
  const item = capture.item;
  if (item !== undefined) return { label: itemName(item), detail: item.id };
  const element = capture.element;
  // A bundler numbers a name it had to keep apart (`Button4`); the number is not the person's word.
  const named = capture.component?.name.replace(/(?<=[A-Za-z]{3})\d{1,2}$/, "");
  const raw = named ?? element.role ?? element.tag;
  const kind = `${raw.charAt(0).toUpperCase()}${raw.slice(1)}`;
  const words = shortText(element.name ?? element.snippet, 32);
  // Extra picks of the same comment are counted after the words, as the path line once did.
  const others = capture.more === undefined ? "" : ` +${capture.more.length} more`;
  return {
    label: `${words === "" ? kind : `${kind} \u00b7 ${words}`}${others}`,
    detail: element.selector,
  };
}

/**
 * Calls `redraw` when the board moves its camera or changes its items, but only while some thread
 * is about a canvas item: a page with none does nothing on a pan. Answers the function that stops it.
 */
export function followBoard(
  page: EventTarget,
  views: () => readonly FeedbackView[],
  redraw: () => void,
): () => void {
  const moved = (): void => {
    if (views().some((view) => view.capture?.item !== undefined)) redraw();
  };
  page.addEventListener(BOARD_MOVED_EVENT, moved);
  return () => page.removeEventListener(BOARD_MOVED_EVENT, moved);
}
