/**
 * @module
 * Drives the built app's page as a person would, over DevTools (#1379): the mouse and the
 * keyboard go through `Input.dispatchMouseEvent`, `Input.dispatchKeyEvent` and
 * `Input.insertText`, the same events a real device sends, so every gesture runs the page's own
 * code. The page is read in two ways: its elements, found by their accessible name, give the
 * points to press; and its state is read through its own bound function, `notoriousRequest`,
 * with read-only Core API requests (`app.state`, `board.open`, `app.board.camera.read`), never a
 * write. A control a dialog has scrolled out of view is brought into it first (`reveal`); a file
 * is handed to a file field as its Open dialog would (`chooseFiles`, `DOM.setFileInputFiles`); and
 * the picture exports ask which points of the window show the board uncovered (`boardShowsAt`,
 * #1414). A step waits for what it expects with `waitFor`, which polls and gives up with a
 * `TimeoutError` naming what never happened.
 *
 * ```mermaid
 * flowchart LR
 *   Step[a step of the run] --> Find[elementCenter: a control by its name]
 *   Find --> Input[click, drag, type, press]
 *   Input --> Page[the app's page]
 *   Step --> Read[request: a read through notoriousRequest]
 *   Read --> Core[the core]
 * ```
 */
import {
  boolean,
  check,
  fieldsOf,
  list,
  number,
  optional,
  read,
  text,
  unknownValue,
} from "@notorious/validation";
import { ArgumentError, IOError, NotFoundError, TimeoutError } from "@notorious/validation/errors";
import { decodeBase64 } from "@std/encoding/base64";
import type { DevToolsSession } from "./devTools.ts";

/**
 * How long a step waits for what it expects before the run gives up.
 */
export const STEP_TIMEOUT_MS = 20_000;

/**
 * How often a wait looks again.
 */
export const POLL_INTERVAL_MS = 100;

/**
 * How many moves a drag is made of, so the page sees a gesture rather than a jump.
 */
export const DRAG_STEPS = 12;

/**
 * The time between two moves of a drag, about one frame.
 */
export const DRAG_STEP_MS = 16;

/**
 * The modifier bits DevTools takes: Alt 1, Ctrl 2, Meta 4, Shift 8.
 */
export const MODIFIERS = Object.freeze({ none: 0, control: 2, shift: 8 });

/**
 * A point on the page, in CSS pixels from its top left.
 */
export interface Point {
  /**
   * Pixels from the left.
   */
  readonly x: number;
  /**
   * Pixels from the top.
   */
  readonly y: number;
}

/**
 * A rectangle on the page, in CSS pixels.
 */
export interface Rectangle extends Point {
  /**
   * Its width.
   */
  readonly width: number;
  /**
   * Its height.
   */
  readonly height: number;
}

/**
 * The keys the run presses, with the code and Windows key number DevTools needs for each.
 */
export const KEYS = Object.freeze({
  Escape: { code: "Escape", keyCode: 27 },
  Enter: { code: "Enter", keyCode: 13 },
  End: { code: "End", keyCode: 35 },
  F6: { code: "F6", keyCode: 117 },
});

/**
 * One of `KEYS`.
 */
export type KeyName = keyof typeof KEYS;

/**
 * The fields of one mouse event beyond its type and point.
 */
interface MouseFields {
  /**
   * Which press of a run of clicks this is: 2 for a double click's second.
   */
  readonly clickCount?: number;
  /**
   * The buttons held: 1 for the left, 0 for none.
   */
  readonly buttons?: number;
  /**
   * The modifier keys held, as `MODIFIERS` adds them up.
   */
  readonly modifiers?: number;
}

/**
 * A point, read from the page.
 */
const POINT = fieldsOf({ x: number({ min: -1e6, max: 1e6 }), y: number({ min: -1e6, max: 1e6 }) });

/**
 * A rectangle, read from the page.
 */
const RECTANGLE = fieldsOf({
  x: number({ min: -1e6, max: 1e6 }),
  y: number({ min: -1e6, max: 1e6 }),
  width: number({ min: 0, max: 1e6 }),
  height: number({ min: 0, max: 1e6 }),
});

/**
 * What `Runtime.evaluate` answers: the value, or the exception the expression threw.
 */
const EVALUATION = fieldsOf({
  result: fieldsOf({ value: optional(unknownValue()) }),
  exceptionDetails: optional(fieldsOf({ text: text({ max: 10_000 }) })),
});

/**
 * The core's reply to a request, as the bound function answers it.
 */
const CORE_REPLY = fieldsOf({
  ok: boolean(),
  value: optional(unknownValue()),
  error: optional(fieldsOf({ message: text({ max: 10_000 }) })),
});

/**
 * The script that finds a visible element by its accessible name: the first one matching
 * `selector` whose `aria-label` is the name, or whose text's first line is (any, for a null
 * name), and answers its center, or null.
 */
function elementScript(selector: string, name: string | null): string {
  return `(() => {
    const wanted = ${JSON.stringify(name)};
    for (const element of document.querySelectorAll(${JSON.stringify(selector)})) {
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      const label = element.getAttribute("aria-label");
      const line = (element.innerText ?? "").trim().split("\\n")[0];
      if (wanted === null || label === wanted || line === wanted) {
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      }
    }
    return null;
  })()`;
}

/**
 * The script that scrolls the first visible element matching `selector` named `name` (as
 * `elementScript` finds it) into view inside whatever scrolls round it, such as a dialog's body,
 * and answers whether there was one.
 */
function revealScript(selector: string, name: string | null): string {
  return `(() => {
    const wanted = ${JSON.stringify(name)};
    for (const element of document.querySelectorAll(${JSON.stringify(selector)})) {
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      const label = element.getAttribute("aria-label");
      const line = (element.innerText ?? "").trim().split("\\n")[0];
      if (wanted === null || label === wanted || line === wanted) {
        element.scrollIntoView({ block: "nearest", inline: "nearest" });
        return true;
      }
    }
    return false;
  })()`;
}

/**
 * How far the outer shadows of a box reach beyond each side of it, in pixels.
 */
export interface ShadowReach {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

/**
 * How far the outer shadows of a computed `box-shadow` value reach beyond each side of the box: a
 * shadow with the offset (x, y), the blur and the spread reaches the blur plus the spread, less x, on the left,
 * more by x on the right, and the same with y above and below; an inset shadow and `none` reach
 * nothing, and a ring with no blur reaches its spread. The widest of the shadows counts for each side. The page
 * runs this function's own text (`Function.prototype.toString`), so it is plain script and the tests
 * hold the very code the page uses.
 */
export function shadowReach(boxShadow: string): ShadowReach {
  const reach = { left: 0, right: 0, top: 0, bottom: 0 };
  if (boxShadow === "none" || boxShadow === "") return reach;
  // The value is a list at its top level commas: the commas inside a color are not its own.
  for (const shadow of boxShadow.split(/,(?![^(]*[)])/)) {
    if (shadow.includes("inset")) continue;
    const bare = shadow.replace(/rgba?[(][^)]*[)]/g, "");
    const lengths = (bare.match(/-?[0-9.]+px/g) ?? []).map((length) => parseFloat(length));
    const [x = 0, y = 0, blur = 0, spread = 0] = lengths;
    const around = Math.max(0, blur) + spread;
    reach.left = Math.max(reach.left, around - x);
    reach.right = Math.max(reach.right, around + x);
    reach.top = Math.max(reach.top, around - y);
    reach.bottom = Math.max(reach.bottom, around + y);
  }
  return reach;
}

/**
 * The page script that finds the board canvas (`board`) and collects, in `covers`, the rectangles
 * of everything drawn over it that is not the board's own cards: each painted, visible element
 * that is positioned or sits in a positioned box, and that either takes the pointer or is frosted,
 * grown on each side by the reach of its outer shadows (`shadowReach`, the page runs its text). A
 * block's card takes no pointer and is not frosted, so a block never covers itself.
 */
const COVERS_SCRIPT = `
    const shadowReach = ${shadowReach.toString()};
    const covers = [];
    if (board !== null) {
      for (const element of document.body.querySelectorAll("*")) {
        if (element.contains(board) || element === board) continue;
        const style = getComputedStyle(element);
        if (style.display === "none") continue;
        if (style.visibility !== "visible" || Number(style.opacity) <= 0.01) continue;
        // Drawn over the canvas only when it, or a box it sits in, is positioned.
        let positioned = false;
        for (let up = element; up !== null && up !== document.body; up = up.parentElement) {
          if (getComputedStyle(up).position !== "static") {
            positioned = true;
            break;
          }
        }
        if (!positioned) continue;
        const reach = shadowReach(style.boxShadow);
        const shadowed = reach.left + reach.right + reach.top + reach.bottom > 0;
        const frosted = style.backdropFilter !== "none" && style.backdropFilter !== "";
        // A block's card takes no pointer and paints the block itself (a sticky's paper and its
        // shadow), so it is the board; chrome that takes no pointer is frosted, as the banner is.
        if (style.pointerEvents === "none" && !frosted) continue;
        const painted = (style.backgroundColor !== "rgba(0, 0, 0, 0)" &&
          style.backgroundColor !== "transparent") || style.backgroundImage !== "none" ||
          frosted || shadowed;
        if (!painted) continue;
        const box = element.getBoundingClientRect();
        if (box.width > 0 && box.height > 0) {
          covers.push({
            x: box.x - reach.left,
            y: box.y - reach.top,
            width: box.width + reach.left + reach.right,
            height: box.height + reach.top + reach.bottom,
          });
        }
      }
    }
`;

/**
 * The script that answers, for each of `points`, whether the board's canvas (the largest canvas
 * on the page) is what the pointer reaches there (`shows`), and the rectangles drawn over the
 * canvas (`covers`, see `COVERS_SCRIPT`). Chrome that takes no pointer, such as the wheel banner or
 * a toast, still darkens what is under it, and its shadow darkens what is beside it, in a picture
 * of the window.
 */
function boardShowsScript(points: readonly Point[]): string {
  return `(() => {
    let board = null;
    let area = -1;
    for (const canvas of document.querySelectorAll("canvas")) {
      const box = canvas.getBoundingClientRect();
      if (box.width * box.height > area) {
        board = canvas;
        area = box.width * box.height;
      }
    }
    ${COVERS_SCRIPT}
    return {
      shows: ${JSON.stringify(points)}.map((point) =>
        board !== null && document.elementFromPoint(point.x, point.y) === board
      ),
      covers,
    };
  })()`;
}

/**
 * The answer of `boardShowsScript`: whether the pointer reaches the board at each point, and the
 * rectangles drawn over it.
 */
const BOARD_SHOWS = fieldsOf({
  shows: list(boolean(), { max: 100_000 }),
  covers: list(
    fieldsOf({
      x: number({ min: -1_000_000, max: 1_000_000 }),
      y: number({ min: -1_000_000, max: 1_000_000 }),
      width: number({ min: 0, max: 1_000_000 }),
      height: number({ min: 0, max: 1_000_000 }),
    }),
    { max: 10_000 },
  ),
});

/**
 * Whether `point` lies inside any of `rectangles`, edges included on the left and top only (a
 * rectangle covers the half open box it draws).
 */
export function coveredByRectangle(point: Point, rectangles: readonly Rectangle[]): boolean {
  return rectangles.some((box) =>
    point.x >= box.x && point.x < box.x + box.width && point.y >= box.y &&
    point.y < box.y + box.height
  );
}

/**
 * What `Runtime.evaluate` answers for an element asked for as a reference: its object id.
 */
const REFERENCE = fieldsOf({
  result: fieldsOf({ objectId: optional(text({ max: 1_000 })) }),
});

/**
 * How long a row must keep its place before a press aims at it, in milliseconds: more than the
 * frames a menu or a card takes to enter, which `duration-fast` and `duration-base` end inside.
 */
export const STABLE_BEAT_MS = 250;

/**
 * Waits `ms` milliseconds.
 */
export function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Asks `probe` every `POLL_INTERVAL_MS` until it answers something other than null, and answers
 * that. Throws a `TimeoutError` saying `what` never happened when `timeoutMs` passes first.
 */
export async function waitFor<Value>(
  what: string,
  probe: () => Promise<Value | null>,
  timeoutMs: number = STEP_TIMEOUT_MS,
): Promise<Value> {
  const deadline = Date.now() + timeoutMs;
  while (true) {
    const value = await probe();
    if (value !== null) return value;
    if (Date.now() >= deadline) {
      throw new TimeoutError({ message: `${what} did not happen within ${timeoutMs} ms` });
    }
    await pause(POLL_INTERVAL_MS);
  }
}

/**
 * The page of the app, driven over one DevTools session.
 */
export class PageDriver {
  readonly #session: DevToolsSession;
  #requestId: number;

  constructor(session: DevToolsSession) {
    this.#session = session;
    // Request ids of one load of the page start at a random number (#269); the run's start far
    // above any the page uses, and it only reads, which the core never remembers.
    this.#requestId = 4_000_000_000 + Math.floor(Math.random() * 1_000_000_000);
  }

  /**
   * Hands every message DevTools sends, as text, to `listener`, or stops with null.
   */
  listenRaw(listener: ((raw: string) => void) | null): void {
    this.#session.listenRaw(listener);
  }

  /**
   * Sends one DevTools protocol command to the page and answers its result, for a run that
   * profiles (`Profiler.start`, `Profiler.stop`).
   */
  async protocol(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    return await this.#session.call(method, params);
  }

  /**
   * Runs `expression` in the page, awaiting a promise, and answers its value. Throws an
   * `IOError` when it throws.
   */
  async evaluate(expression: string): Promise<unknown> {
    const answer = read(
      EVALUATION,
      await this.#session.call("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
      }),
      "Runtime.evaluate",
    );
    if (answer.exceptionDetails !== undefined) {
      throw new IOError({ message: `the page threw: ${answer.exceptionDetails.text}` });
    }
    return answer.result.value;
  }

  /**
   * Sends one read-only Core API request through the page's bound function and answers its
   * value. Throws an `IOError` when the core refuses it.
   */
  async request(method: string, params: Record<string, unknown>): Promise<unknown> {
    this.#requestId += 1;
    const message = { type: "request", id: this.#requestId, method, params };
    const reply = read(
      CORE_REPLY,
      await this.evaluate(`window.bindings.notoriousRequest(${JSON.stringify(message)})`),
      method,
    );
    if (!reply.ok) {
      throw new IOError({ message: `the core refused ${method}: ${reply.error?.message ?? ""}` });
    }
    return reply.value;
  }

  /**
   * The center of the first visible element matching `selector` named `name` (any, for null),
   * or null when none is showing.
   */
  async elementCenter(selector: string, name: string | null): Promise<Point | null> {
    const found = await this.evaluate(elementScript(selector, name));
    if (found === null) return null;
    return read(POINT, found, `the ${name ?? selector} element`);
  }

  /**
   * Waits for the element matching `selector` named `name` (any, for null), and presses it.
   */
  async press(selector: string, name: string | null): Promise<void> {
    const center = await waitFor(
      `"${name ?? selector}" showing`,
      () => this.stableCenter(selector, name),
    );
    await this.click(center);
  }

  /**
   * The center of the element as `elementCenter` finds it, answered only once it has not moved
   * for a short beat: a menu or a card entering scales or slides into its place, and a press aimed
   * at where its row was a few frames ago lands beside it (the File menu's New board, pressed on
   * a row still growing, left the menu open and no board made). Null while there is none or it is
   * still moving.
   */
  async stableCenter(selector: string, name: string | null): Promise<Point | null> {
    const first = await this.elementCenter(selector, name);
    if (first === null) return null;
    await pause(STABLE_BEAT_MS);
    const second = await this.elementCenter(selector, name);
    if (second === null) return null;
    const still = Math.abs(second.x - first.x) <= 0.5 && Math.abs(second.y - first.y) <= 0.5;
    return still ? second : null;
  }

  /**
   * Scrolls the element matching `selector` named `name` (any, for null) into view inside what
   * scrolls round it, such as a dialog's body, so a press lands on it. Answers false when none is
   * showing.
   */
  async reveal(selector: string, name: string | null): Promise<boolean> {
    return (await this.evaluate(revealScript(selector, name))) === true;
  }

  /**
   * Hands `files`, full paths, to the file field matching `selector`, as choosing them in the
   * field's Open dialog does: the field's change event runs the page's own code. Throws a
   * `NotFoundError` when no element matches.
   */
  async chooseFiles(selector: string, files: readonly string[]): Promise<void> {
    const found = read(
      REFERENCE,
      await this.#session.call("Runtime.evaluate", {
        expression: `document.querySelector(${JSON.stringify(selector)})`,
        returnByValue: false,
      }),
      "Runtime.evaluate",
    );
    const objectId = found.result.objectId;
    if (objectId === undefined) {
      throw new NotFoundError({ message: `no file field matches ${selector}` });
    }
    try {
      await this.#session.call("DOM.setFileInputFiles", { objectId, files: [...files] });
    } finally {
      await this.#session.call("Runtime.releaseObject", { objectId });
    }
  }

  /**
   * The screenshot's pixels a page pixel: the page's device pixel ratio.
   */
  async pixelRatio(): Promise<number> {
    return read(number({ min: 0.25, max: 8 }), await this.evaluate("devicePixelRatio"), "ratio");
  }

  /**
   * For each of `points`, whether the board's canvas is what shows there, with nothing of the
   * window's chrome over it.
   */
  async boardShowsAt(points: readonly Point[]): Promise<boolean[]> {
    const answer = read(
      BOARD_SHOWS,
      await this.evaluate(boardShowsScript(points)),
      "the points the board shows at",
    );
    if (answer.shows.length !== points.length) {
      throw new ArgumentError({ message: "the page answered for another number of points" });
    }
    return points.map((point, index) =>
      answer.shows[index] === true && !coveredByRectangle(point, answer.covers)
    );
  }

  /**
   * True when the element matching `selector` named `name` (any, for null) is showing.
   */
  async showing(selector: string, name: string | null): Promise<boolean> {
    return (await this.elementCenter(selector, name)) !== null;
  }

  /**
   * The bounds of the board's canvas: the largest canvas on the page.
   */
  async canvasBounds(): Promise<Rectangle> {
    const found = await this.evaluate(`(() => {
      let best = null;
      for (const canvas of document.querySelectorAll("canvas")) {
        const box = canvas.getBoundingClientRect();
        if (best === null || box.width * box.height > best.width * best.height) {
          best = { x: box.x, y: box.y, width: box.width, height: box.height };
        }
      }
      return best;
    })()`);
    return read(RECTANGLE, found, "the board's canvas");
  }

  /**
   * Clicks at `point`, `count` times in a row (two is a double click), holding `modifiers`.
   */
  async click(point: Point, count = 1, modifiers: number = MODIFIERS.none): Promise<void> {
    await this.#mouse("mouseMoved", point, { modifiers });
    for (let i = 1; i <= count; i++) {
      await this.#mouse("mousePressed", point, { clickCount: i, buttons: 1, modifiers });
      await this.#mouse("mouseReleased", point, { clickCount: i, buttons: 0, modifiers });
    }
  }

  /**
   * Presses the left button at `from`, moves to `to` in `DRAG_STEPS` moves a frame apart, and
   * lets go there.
   */
  async drag(from: Point, to: Point): Promise<void> {
    await this.#mouse("mouseMoved", from, {});
    await this.#mouse("mousePressed", from, { clickCount: 1, buttons: 1 });
    for (let i = 1; i <= DRAG_STEPS; i++) {
      const step = {
        x: from.x + (to.x - from.x) * i / DRAG_STEPS,
        y: from.y + (to.y - from.y) * i / DRAG_STEPS,
      };
      await this.#mouse("mouseMoved", step, { buttons: 1 });
      await pause(DRAG_STEP_MS);
    }
    await this.#mouse("mouseReleased", to, { clickCount: 1, buttons: 0 });
  }

  /**
   * Turns the mouse wheel at `point` by `deltaY` pixels, holding `modifiers`.
   */
  async wheel(point: Point, deltaY: number, modifiers: number = MODIFIERS.none): Promise<void> {
    await this.#session.call("Input.dispatchMouseEvent", {
      type: "mouseWheel",
      x: point.x,
      y: point.y,
      deltaX: 0,
      deltaY,
      modifiers,
    });
  }

  /**
   * Types `value` where the focus is, as text a keyboard or an input method enters.
   */
  async type(value: string): Promise<void> {
    await this.#session.call("Input.insertText", { text: value });
  }

  /**
   * Presses and lets go of `key`, holding `modifiers`.
   */
  async key(key: KeyName, modifiers: number = MODIFIERS.none): Promise<void> {
    const { code, keyCode } = KEYS[key];
    const fields = { key, code, windowsVirtualKeyCode: keyCode, modifiers };
    await this.#session.call("Input.dispatchKeyEvent", { type: "rawKeyDown", ...fields });
    await this.#session.call("Input.dispatchKeyEvent", { type: "keyUp", ...fields });
  }

  /**
   * Presses and lets go of the letter or digit `character` as a keyboard does: a key down that
   * carries the character, so the page sees a `keydown` and types it (`type` inserts text and
   * sends no key). With `modifiers` held (Control for a shortcut) no text is carried. Refuses
   * anything but one letter or digit with an `ArgumentError`.
   */
  async character(character: string, modifiers: number = MODIFIERS.none): Promise<void> {
    if (!/^[a-z0-9]$/.test(character)) {
      throw new ArgumentError({ message: "a key to press is one lower case letter or digit" });
    }
    const upper = character.toUpperCase();
    const code = /[0-9]/.test(character) ? `Digit${character}` : `Key${upper}`;
    const fields = {
      key: character,
      code,
      windowsVirtualKeyCode: upper.charCodeAt(0),
      // A shortcut carries no text, as a held Control key gives none.
      ...(modifiers === MODIFIERS.none ? { text: character, unmodifiedText: character } : {}),
      modifiers,
    };
    await this.#session.call("Input.dispatchKeyEvent", { type: "keyDown", ...fields });
    await this.#session.call("Input.dispatchKeyEvent", { type: "keyUp", ...fields });
  }

  /**
   * Focuses the `index`th text field showing on the page and selects its text, so typing
   * replaces it. Answers false when there is no such field.
   */
  async selectField(index: number): Promise<boolean> {
    if (!Number.isFinite(index) || index < 0) return false;
    const done = await this.evaluate(`(() => {
      const fields = [...document.querySelectorAll("input, textarea")]
        .filter((field) => field.getBoundingClientRect().width > 0);
      const field = fields[${Math.trunc(index)}];
      if (field === undefined) return false;
      field.focus();
      field.select();
      return true;
    })()`);
    return check(boolean(), done).ok && done === true;
  }

  /**
   * A picture of the page as it shows now, as PNG bytes.
   */
  async screenshot(): Promise<Uint8Array> {
    const answer = read(
      fieldsOf({ data: text({ max: 64_000_000 }) }),
      await this.#session.call("Page.captureScreenshot", { format: "png" }),
      "Page.captureScreenshot",
    );
    return decodeBase64(answer.data);
  }

  async #mouse(type: string, point: Point, fields: MouseFields): Promise<void> {
    await this.#session.call("Input.dispatchMouseEvent", {
      type,
      x: point.x,
      y: point.y,
      // A move with no button held names none, as a real mouse's does.
      button: type === "mouseMoved" && (fields.buttons ?? 0) === 0 ? "none" : "left",
      ...fields,
    });
  }
}
