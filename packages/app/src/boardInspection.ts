/**
 * @module
 * The board's inspection: a read only answer to "what is drawn at this place" or "where is item
 * `id` now", for a script that shares the page with the app and cannot see inside the canvas,
 * such as a development tool that points at a block and needs its id, kind and box. The canvas
 * draws every block and connector as pixels, so the page's own elements say nothing about them.
 *
 * The protocol is three document events and names no tool:
 *
 * - `notorious:board-inspect`: a `CustomEvent` whose `detail` is `{ at: { x, y } }` (a place in
 *   the window, in CSS pixels) or `{ id }` (an item). The listener answers by setting
 *   `detail.answer` to an `InspectedItem`, or leaves it `null` for no item, an item that is gone
 *   or a request it does not read. The event is synchronous, so the answer is there when
 *   `dispatchEvent` returns.
 * - `notorious:board-moved`: a plain event the page sends when the camera moved or the board's
 *   items changed, so a script that follows an item redraws on the next frame and not on a timer.
 *
 * - `notorious:board-picture`: a `CustomEvent` whose `detail` is `{ id }`. The listener answers by
 *   setting `detail.answer` to a promise of a PNG `Blob` of that block as the board draws it, or
 *   to a promise of null; it leaves `answer` null when the id is not a block of the open board.
 *
 * Nothing here writes: no command, no change to the board, and no text beyond a short title and
 * snippet leaves the scene. Every size is capped and every request is read through a schema.
 */
import type { Camera, Point, Rect, SceneBlock } from "@notorious/canvas";
import { check, fieldsOf, number, object, optional, text } from "@notorious/validation";

/**
 * The name of the event that asks the board what is at a place or where an item is.
 */
export const BOARD_INSPECT_EVENT = "notorious:board-inspect";

/**
 * The name of the event that asks for a picture of a block.
 */
export const BOARD_PICTURE_EVENT = "notorious:board-picture";

/**
 * The longest side of a block's picture, in pixels, and the scale at most a board unit is drawn at.
 */
export const PICTURE_SIDE = 1_200;

/**
 * The name of the event the page sends when the camera moved or the board's items changed.
 */
export const BOARD_MOVED_EVENT = "notorious:board-moved";

/**
 * The longest title or text snippet an answer carries, in characters.
 */
export const INSPECTION_TEXT_LIMIT = 200;

/**
 * The longest item id a request may name, in characters. Real ids are short; a longer one is
 * refused before it is looked up.
 */
export const INSPECTION_ID_LIMIT = 100;

/**
 * A box in pixels or board units.
 */
export interface InspectedBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * What the board knows of one item at the moment of the question.
 */
export interface InspectedItem {
  readonly id: string;
  /**
   * The board the item is on.
   */
  readonly boardId: string;
  /**
   * The block's kind (`stickyNote`, `frame` and so on).
   */
  readonly type: string;
  /**
   * Where the item is on the board, in board units.
   */
  readonly board: InspectedBox;
  /**
   * Where it is drawn now, in CSS pixels from the window's top start corner.
   */
  readonly screen: InspectedBox;
  readonly zoom: number;
  /**
   * Whether any of it is inside the canvas now.
   */
  readonly visible: boolean;
  readonly title: string;
  readonly text: string;
  readonly parent: string | null;
  readonly locked: boolean;
  readonly collapsed: boolean;
}

/**
 * The scene's side of the questions: what `BoardScene` answers and the page already reads for the
 * eyedropper (`DropperScene`).
 */
export interface InspectionScene {
  readonly camera: Camera;
  blockAt(screen: Point): string | undefined;
  block(id: string): SceneBlock | undefined;
  /**
   * The connector whose line is within reach of a window point. A scene that cannot say leaves it
   * out, and connectors are then not answered.
   */
  connectorAtScreen?(screen: Point): string | undefined;
  /**
   * The board rectangle that holds connector `id`'s line, or undefined for none.
   */
  connectorBounds?(id: string): Rect | undefined;
  /**
   * The connector `id` as the scene holds it, or undefined for none.
   */
  connector?(id: string): { readonly label: string } | undefined;
  /**
   * Whether connector `id` is locked in place.
   */
  connectorLocked?(id: string): boolean;
}

/**
 * Where the canvas sits in the window, in CSS pixels.
 */
export interface InspectionHost {
  /**
   * The id of the board the canvas draws, so a reader can name the item to the board's tools.
   */
  readonly boardId: string;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/**
 * What a request may hold: a place in the window, or an item's id. Other fields of the event's
 * detail (the answer's place) are left unread.
 */
const requestSchema = fieldsOf({
  at: optional(
    object({
      x: number({ min: -100_000, max: 100_000 }),
      y: number({ min: -100_000, max: 100_000 }),
    }),
  ),
  id: optional(text({ min: 1, max: INSPECTION_ID_LIMIT })),
});

/**
 * Cuts text to the answer's limit without splitting a surrogate pair.
 */
function shortened(value: string): string {
  const flat = value.replace(/\s+/g, " ").trim();
  if (flat.length <= INSPECTION_TEXT_LIMIT) return flat;
  const cut = flat.slice(0, INSPECTION_TEXT_LIMIT - 1);
  const last = cut.charCodeAt(cut.length - 1);
  return `${last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut}…`;
}

/**
 * Rounds to one decimal, so an answer carries no float noise.
 */
function rounded(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * The box of a board rectangle on the screen, as the camera shows it, moved by the canvas's own
 * place in the window.
 */
function onScreen(camera: Camera, host: InspectionHost, area: Rect): InspectedBox {
  return {
    x: rounded((area.x - camera.x) * camera.zoom + host.left),
    y: rounded((area.y - camera.y) * camera.zoom + host.top),
    width: rounded(area.w * camera.zoom),
    height: rounded(area.h * camera.zoom),
  };
}

/**
 * Whether any part of `box` is inside the canvas.
 */
function overlaps(box: InspectedBox, host: InspectionHost): boolean {
  return box.x < host.left + host.width && box.x + box.width > host.left &&
    box.y < host.top + host.height && box.y + box.height > host.top;
}

/**
 * Builds the answer from a board rectangle and the facts the scene holds.
 */
function answerOf(
  scene: InspectionScene,
  host: InspectionHost,
  area: Rect,
  facts: Pick<
    InspectedItem,
    "id" | "type" | "title" | "text" | "parent" | "locked" | "collapsed"
  >,
): InspectedItem {
  const screen = onScreen(scene.camera, host, area);
  return {
    ...facts,
    boardId: host.boardId,
    board: {
      x: rounded(area.x),
      y: rounded(area.y),
      width: rounded(area.w),
      height: rounded(area.h),
    },
    screen,
    zoom: rounded(scene.camera.zoom * 1000) / 1000,
    visible: overlaps(screen, host),
  };
}

/**
 * The item a block id names, or null when the scene holds none.
 */
function blockAnswer(
  scene: InspectionScene,
  host: InspectionHost,
  id: string,
): InspectedItem | null {
  const block = scene.block(id);
  if (block === undefined) return null;
  const area = { x: block.x, y: block.y, w: block.w, h: block.h };
  return answerOf(scene, host, area, {
    id: block.id,
    type: block.kind,
    title: shortened(block.title),
    text: shortened(block.text),
    parent: block.parent,
    locked: block.locked,
    collapsed: block.collapsed,
  });
}

/**
 * The item a connector id names, kind `connector`, or null when the scene holds none or cannot say.
 * Its box is the rectangle that holds its line; a connector has no parent and never collapses.
 */
function connectorAnswer(
  scene: InspectionScene,
  host: InspectionHost,
  id: string,
): InspectedItem | null {
  const line = scene.connector?.(id);
  const area = scene.connectorBounds?.(id);
  if (line === undefined || area === undefined) return null;
  return answerOf(scene, host, area, {
    id,
    type: "connector",
    title: shortened(line.label),
    text: "",
    parent: null,
    locked: scene.connectorLocked?.(id) ?? false,
    collapsed: false,
  });
}

/**
 * Answers one request against the scene: the connector line within reach of a place in the window,
 * else the block drawn there, or the block or connector with an id. Null for a request it does not
 * read, a place outside the canvas, an item that is gone or nothing there.
 */
export function inspectBoard(
  scene: InspectionScene,
  host: InspectionHost,
  request: unknown,
): InspectedItem | null {
  const read = check(requestSchema, request, "board inspection");
  if (!read.ok) return null;
  const { at, id } = read.value;
  if (id !== undefined) return blockAnswer(scene, host, id) ?? connectorAnswer(scene, host, id);
  if (at === undefined) return null;
  const local = { x: at.x - host.left, y: at.y - host.top };
  if (local.x < 0 || local.y < 0 || local.x > host.width || local.y > host.height) return null;
  // A line within reach of the point wins: lines are thin, so a press that reaches one means it.
  const line = scene.connectorAtScreen?.(local);
  if (line !== undefined) return connectorAnswer(scene, host, line);
  const block = scene.blockAt(local);
  return block === undefined ? null : blockAnswer(scene, host, block);
}

/**
 * What a request's event carries: the request's fields, and the place the answer goes.
 */
interface InspectionDetail {
  answer: unknown;
}

/**
 * What makes a block's picture: a PNG of block `id` as drawn, or null where the page cannot paint.
 */
export type PictureMaker = (id: string, block: SceneBlock) => Promise<Blob | null>;

/**
 * What a picture request names: a block's id and nothing else is read.
 */
const pictureRequestSchema = fieldsOf({ id: text({ min: 1, max: INSPECTION_ID_LIMIT }) });

/**
 * The scale a block of `width` by `height` board units is painted at: two pixels a unit, less when
 * that would make a side longer than `PICTURE_SIDE`.
 */
export function pictureScale(width: number, height: number): number {
  const longest = Math.max(width, height);
  return Number.isFinite(longest) && longest > 0 ? Math.min(2, PICTURE_SIDE / longest) : 1;
}

/**
 * Whether `value` is an event detail the inspector can answer into: an object with an `answer`
 * that is still null, so a second board listening never overwrites the first one's answer.
 */
function isOpenDetail(value: unknown): value is InspectionDetail {
  return typeof value === "object" && value !== null && Reflect.get(value, "answer") === null;
}

/**
 * Listens for the inspection event while a board is open, and tells the page when the board moved.
 */
export class BoardInspector {
  readonly #target: EventTarget;
  readonly #sceneOf: () => InspectionScene | null;
  readonly #hostOf: () => InspectionHost | null;
  readonly #pictureOf: PictureMaker | null;
  #listening = false;

  constructor(
    target: EventTarget,
    sceneOf: () => InspectionScene | null,
    hostOf: () => InspectionHost | null,
    pictureOf: PictureMaker | null = null,
  ) {
    this.#target = target;
    this.#sceneOf = sceneOf;
    this.#hostOf = hostOf;
    this.#pictureOf = pictureOf;
  }

  /**
   * Starts answering. Calling it twice listens once.
   */
  start(): void {
    if (this.#listening) return;
    this.#listening = true;
    this.#target.addEventListener(BOARD_INSPECT_EVENT, this.#answer);
    this.#target.addEventListener(BOARD_PICTURE_EVENT, this.#picture);
  }

  /**
   * Stops answering, as the board closes.
   */
  stop(): void {
    if (!this.#listening) return;
    this.#listening = false;
    this.#target.removeEventListener(BOARD_INSPECT_EVENT, this.#answer);
    this.#target.removeEventListener(BOARD_PICTURE_EVENT, this.#picture);
  }

  /**
   * Tells the page the camera moved or the board's items changed.
   */
  moved(): void {
    if (this.#listening) this.#target.dispatchEvent(new Event(BOARD_MOVED_EVENT));
  }

  readonly #picture = (event: Event): void => {
    if (!(event instanceof CustomEvent) || !isOpenDetail(event.detail)) return;
    const read = check(pictureRequestSchema, event.detail, "board picture");
    const scene = this.#sceneOf();
    const make = this.#pictureOf;
    if (!read.ok || scene === null || make === null) return;
    const block = scene.block(read.value.id);
    if (block === undefined) return;
    event.detail.answer = make(read.value.id, block);
  };

  readonly #answer = (event: Event): void => {
    if (!(event instanceof CustomEvent) || !isOpenDetail(event.detail)) return;
    const scene = this.#sceneOf();
    const host = this.#hostOf();
    if (scene === null || host === null) return;
    event.detail.answer = inspectBoard(scene, host, event.detail);
  };
}

/**
 * Where the board's canvas sits in the window, for an element that holds it, or null before it is
 * drawn.
 */
export function hostBoxOf(element: Element | null, boardId: string): InspectionHost | null {
  if (element === null) return null;
  const box = element.getBoundingClientRect();
  return { boardId, left: box.left, top: box.top, width: box.width, height: box.height };
}
