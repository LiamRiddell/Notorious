/// <reference lib="dom" />
/**
 * @module
 * The picture of what was picked (ADR-0621), taken when the pick is made and sent with the comment.
 * An item the canvas draws is painted by the board itself (it answers the `notorious:board-picture`
 * event with a PNG of the block, as the board draws it); a page element is drawn by the browser
 * from a copy of it with its computed styles written in, as an SVG picture. Both are best effort
 * and never raise: a page that cannot be drawn this way (a cross-origin image taints the canvas, an
 * element too large, a board that does not answer) has no picture, and the comment is sent
 * as before. The picture stays on this machine: it goes only to the loopback feedback server.
 */
import { FEEDBACK_IMAGE_LIMITS } from "../images.ts";
import type { FeedbackCapture } from "../schema.ts";
import { itemName } from "./canvasItems.ts";

/**
 * The name of the event that asks the board for a PNG of a block. The app states it too, and a test
 * holds the two equal.
 */
export const BOARD_PICTURE_EVENT = "notorious:board-picture";

/**
 * A picture ready to send: its words, what it shows and the PNG.
 */
export interface Picture {
  readonly role: "picked";
  readonly alt: string;
  readonly blob: Blob;
}

/**
 * The longest side of an element's picture in CSS pixels, and the most elements copied to draw it.
 */
export const ELEMENT_PICTURE_LIMITS = { side: 1_600, nodes: 600, milliseconds: 4_000 } as const;

/**
 * The pictures being taken, by the capture's element description, which a sent comment shares with
 * the capture it was made from.
 */
const taking = new WeakMap<object, Promise<Picture | null>>();

/**
 * The words that say what a picture shows.
 */
export function altOf(capture: FeedbackCapture): string {
  const item = capture.item;
  const what = item === undefined
    ? `${capture.element.tag} ${capture.element.name ?? capture.element.snippet}`.trim()
    : itemName(item);
  return `Screenshot of ${what}, as it looked when you commented`.slice(
    0,
    FEEDBACK_IMAGE_LIMITS.alt,
  );
}

/**
 * Asks the board for a PNG of block `id`, or null when it does not answer, answers with anything
 * else or answers with a picture over the limit.
 */
export async function boardPicture(page: EventTarget, id: string): Promise<Blob | null> {
  const detail: { id: string; answer: unknown } = { id, answer: null };
  page.dispatchEvent(new CustomEvent(BOARD_PICTURE_EVENT, { detail }));
  const made: unknown = await detail.answer;
  const fits = made instanceof Blob && made.type === "image/png" && made.size > 0 &&
    made.size <= FEEDBACK_IMAGE_LIMITS.bytes;
  return fits ? made : null;
}

function drawn(element: Element, view: Window, budget: { left: number }): Element | null {
  if (budget.left <= 0) return null;
  budget.left -= 1;
  const tag = element.tagName.toLowerCase();
  // Nothing that runs, loads a page or holds pixels the clone cannot carry goes into the copy.
  if (["script", "iframe", "object", "embed", "canvas", "video", "audio"].includes(tag)) {
    return element.ownerDocument.createElement("span");
  }
  const copy = element.cloneNode(false);
  if (!(copy instanceof Element)) return null;
  const style = view.getComputedStyle(element);
  const written = [...style].map((name) => `${name}:${style.getPropertyValue(name)}`).join(";");
  copy.setAttribute("style", written);
  for (const child of element.childNodes) {
    if (child instanceof Element) {
      const inner = drawn(child, view, budget);
      if (inner === null) return null;
      copy.append(inner);
    } else if (child instanceof Text) copy.append(child.cloneNode(false));
  }
  return copy;
}

/**
 * The color the page shows behind `element`: the first background that is not clear on the way up,
 * so a picture of a transparent control is not white text on nothing.
 */
function backdropOf(element: Element, view: Window): string {
  for (let at: Element | null = element; at !== null; at = at.parentElement) {
    const color = view.getComputedStyle(at).backgroundColor;
    if (color !== "" && color !== "transparent" && !/rgba?\(.*,\s*0\)$/.test(color)) return color;
  }
  return "white";
}

function load(address: string, page: Document): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = page.createElement("img");
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = address;
  });
}

/**
 * A PNG of `element` as the browser draws it, or null when it is empty, too large, has too many
 * parts, or cannot be drawn into a picture this page may read.
 */
export async function elementPicture(page: Document, element: Element): Promise<Blob | null> {
  const view = page.defaultView;
  const box = element.getBoundingClientRect();
  const largest = Math.max(box.width, box.height);
  if (view === null || largest < 1 || element instanceof HTMLCanvasElement) return null;
  const copy = drawn(element, view, { left: ELEMENT_PICTURE_LIMITS.nodes });
  if (copy === null) return null;
  const width = Math.ceil(box.width);
  const height = Math.ceil(box.height);
  const markup = new XMLSerializer().serializeToString(copy);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
    `<foreignObject width="100%" height="100%">${markup}</foreignObject></svg>`;
  const image = await load(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, page);
  if (image === null) return null;
  const scale = Math.min(2, ELEMENT_PICTURE_LIMITS.side / largest);
  const canvas = page.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  try {
    const context = canvas.getContext("2d");
    if (context !== null) {
      context.fillStyle = backdropOf(element, view);
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
    }
    return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  } catch (error) {
    // A canvas the picture tainted refuses to be read: that page has no picture.
    if (!(error instanceof DOMException)) throw error;
    return null;
  }
}

function within<Value>(work: Promise<Value>, milliseconds: number): Promise<Value | null> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(null), milliseconds);
    work.then((value) => resolve(value), (error: unknown) => reject(error)).finally(() =>
      clearTimeout(timer)
    );
  });
}

/**
 * Starts the picture of a pick: of the canvas item when the capture names one, else of `element`.
 * It never rejects for a page that cannot be drawn; the answer is null then. A later call for the
 * same capture takes the picture this one started.
 */
export function startPicture(
  page: Document,
  element: Element,
  capture: FeedbackCapture,
): void {
  const blob = capture.item === undefined
    ? elementPicture(page, element)
    : boardPicture(page, capture.item.id);
  const picture = within(blob, ELEMENT_PICTURE_LIMITS.milliseconds).then((made) =>
    made === null ? null : { role: "picked" as const, alt: altOf(capture), blob: made }
  );
  // A failure nobody expected goes to the page's watchdog; the comment is sent without a picture.
  taking.set(
    capture.element,
    picture.catch((error: unknown) => {
      reportError(error);
      return null;
    }),
  );
}

/**
 * The picture started for the pick that `capture` came from, or null when none was started (a draft
 * restored after a reload) or none could be taken.
 */
export function takenPicture(capture: FeedbackCapture): Promise<Picture | null> {
  return taking.get(capture.element) ?? Promise.resolve(null);
}
