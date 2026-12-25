/**
 * @module
 * What a person does to the one shape a `@window` scenario is about, and what the window paints
 * over it (#1825). Every act is the pointer's, the keyboard's or a named button's; every look is at
 * what the page has drawn: the shape's own outline and the pixels painted over the board.
 */
import { eventually } from "#test-kit";
import type { MediaPage } from "../../tools/launchMedia/playwrightLoader.ts";
import type { Box } from "../runner/dimming.ts";
import { ScenarioError } from "../runner/gherkin.ts";
import type { HandsPlace } from "../runner/hands.ts";
import type { PagePerson } from "../runner/window.ts";
import {
  curveError,
  handlePlaces,
  handlesOnCorners,
  lineCurveError,
  type LineReading,
  ovalError,
  type Point,
  readLine,
} from "./lineReading.ts";

/**
 * How long the page is given to show something, in milliseconds.
 */
const SHOWN_MS = 30_000;

/**
 * How far outside a selected shape its line and its handles are, in pixels.
 */
const SELECTION_REACH = 16;

/**
 * The lines a person can see over a shape, and how far outside its outline each runs, in pixels.
 */
export const LINES = Object.freeze({ hover: 0, find: 3, agent: 3, selection: SELECTION_REACH });

/**
 * One of the lines a person can see over a shape.
 */
export type LineKind = keyof typeof LINES;

/**
 * Places a drawn outline passes through and places it stays clear of, each as a share of the width
 * and the height of the box it is drawn in, from the top left.
 */
export interface Form {
  readonly through: readonly Point[];
  readonly clear: readonly Point[];
}

/**
 * How near the outline passes a place it goes through, in pixels.
 */
const TOUCHING = 4;

/**
 * The rows of the window a large oval's edge is read in: those with nothing over the board.
 */
const EDGE_ROWS = { top: 170, bottom: 820 } as const;

/**
 * How far inside a large oval's right edge the pointer rests to have its line drawn, in pixels.
 */
const INSIDE_EDGE = 120;

/**
 * The share of the outline a line runs along when it follows it, the parts under a handle aside. The
 * rest is where a line cuts a sharp corner.
 */
const WHOLE = 0.97;

/**
 * How far off a true circle a browser draws an arc, as a share of its radius: it draws a quarter as
 * one cubic curve. That is smooth, so it does not count against the edge.
 */
const ARC_DRAWN = 0.00028;

/**
 * How long a line is given to appear or fade, in milliseconds.
 */
const SEEN_MS = 10_000;

/**
 * The drawn shape: the box its outline is drawn in before any turn, and points along the outline as
 * it lies on the page, at most two pixels apart. A shape fading out is not read.
 */
const DRAWN_SHAPE = `(() => {
  const drawing = document.querySelector('[data-block][data-kind="shape"] svg[data-outline="shown"]');
  const line = drawing?.querySelector("path");
  if (!line) return "null";
  const place = line.getScreenCTM();
  const count = Math.min(4000, Math.ceil(line.getTotalLength() * Math.hypot(place.a, place.b) / 2));
  const outline = [];
  for (let at = 0; at < count; at++) {
    const point = line.getPointAtLength(line.getTotalLength() * at / count).matrixTransform(place);
    outline.push([point.x, point.y]);
  }
  const box = drawing.getBoundingClientRect();
  return JSON.stringify({ box: [box.x, box.y, box.width, box.height], outline });
})()`;

/**
 * The pixels painted over the board, as places on the page: the layer that has the lines, the
 * handles and the dots and nothing of the board itself.
 */
const PAINTED_OVER = `(() => {
  const layer = document.querySelector("canvas[data-layer='overlay']");
  if (!layer?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return "[]";
  const at = layer.getBoundingClientRect();
  const { data } = layer.getContext("2d").getImageData(0, 0, layer.width, layer.height);
  const painted = [];
  for (let pixel = 0; pixel * 4 < data.length; pixel++) {
    if (data[pixel * 4 + 3] < 60) continue;
    painted.push([pixel % layer.width + at.x, Math.floor(pixel / layer.width) + at.y]);
  }
  return JSON.stringify(painted);
})()`;

/**
 * The points in `value`, which the page answered. Anything that is not one is left out.
 */
function pointsIn(value: unknown): Point[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((each: unknown): Point[] => {
    const [x, y]: unknown[] = Array.isArray(each) ? each : [];
    return typeof x === "number" && typeof y === "number" ? [[x, y]] : [];
  });
}

/**
 * The shape as the page draws it.
 */
interface DrawnShape {
  readonly box: Box;
  readonly outline: readonly Point[];
}

/**
 * The person's hands and eyes on the scenario's one shape, and those of a second person once one
 * joined.
 */
export class ShapeHands {
  readonly #place: HandsPlace;
  readonly #window: () => PagePerson;
  #other: ShapeHands | null = null;

  /**
   * Makes the hands of the scenario at `place`, in the window `window` answers: the person's own
   * unless it says another.
   */
  constructor(place: HandsPlace, window: () => PagePerson = () => place.window()) {
    this.#place = place;
    this.#window = window;
  }

  /**
   * The page of the window the hands are at.
   */
  get #page(): MediaPage {
    return this.#window().page;
  }

  /**
   * Has a second person open the same board in a window of their own.
   */
  async joinsAnotherPerson(): Promise<void> {
    const window = await this.#place.opensAnotherWindow();
    this.#other = new ShapeHands(this.#place, () => window);
  }

  /**
   * The second person's hands. A step that needs them before they joined is written wrong.
   */
  get otherPerson(): ShapeHands {
    if (this.#other === null) {
      throw new ScenarioError("scenario.invalid", "The scenario has no second person yet");
    }
    return this.#other;
  }

  /**
   * The shape as it is drawn now, or null when none is.
   */
  async #drawn(): Promise<DrawnShape | null> {
    const read: unknown = JSON.parse(await this.#page.evaluate<string>(DRAWN_SHAPE));
    if (typeof read !== "object" || read === null) return null;
    const [x, y, width, height]: unknown[] = Array.isArray(Reflect.get(read, "box"))
      ? Reflect.get(read, "box")
      : [];
    if (
      typeof x !== "number" || typeof y !== "number" || typeof width !== "number" ||
      typeof height !== "number"
    ) return null;
    return { box: { x, y, width, height }, outline: pointsIn(Reflect.get(read, "outline")) };
  }

  /**
   * The shape once it is drawn and where it stays: two looks in a row find it in the same place.
   */
  async #still(): Promise<DrawnShape> {
    let last = "";
    return await eventually(
      async () => {
        const drawn = await this.#drawn();
        const now = JSON.stringify(drawn);
        const same = drawn !== null && now === last;
        last = now;
        return same ? drawn : null;
      },
      "the shape to be drawn and still",
      SHOWN_MS,
      100,
    );
  }

  /**
   * The middle of the shape on the page.
   */
  async #middle(): Promise<{ x: number; y: number }> {
    const { box } = await this.#still();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }

  /**
   * Brings the whole shape into view, as Shift+1 does.
   */
  async bringsIntoView(): Promise<void> {
    await this.#still();
    await this.#page.keyboard.press("Shift+1");
    await this.#still();
  }

  /**
   * Points at the middle of the shape.
   */
  async pointsAt(): Promise<void> {
    const middle = await this.#middle();
    await this.#page.mouse.move(middle.x, middle.y, { steps: 5 });
  }

  /**
   * Points at the shape, sees its line, then points inside the top left corner of its box, where an
   * oval is not. Coming from the shape shows that the pointer is seen at all.
   */
  async pointsAtEmptyCorner(): Promise<void> {
    await this.pointsAt();
    await this.seesLine("hover");
    const { box } = await this.#still();
    await this.#page.mouse.move(box.x + box.width / 20, box.y + box.height / 20, { steps: 5 });
  }

  /**
   * Presses the shape, which selects it, and takes the pointer off the board, so no hover line is
   * drawn with the selection's.
   */
  async selects(): Promise<void> {
    const middle = await this.#middle();
    await this.#page.mouse.click(middle.x, middle.y);
    await this.#page.mouse.move(2, 2, { steps: 3 });
  }

  /**
   * Leaves the selection.
   */
  async deselects(): Promise<void> {
    await this.#page.keyboard.press("Escape");
  }

  /**
   * Makes the selected shape an `outline`, called as the shape menu calls it.
   */
  async switchesTo(outline: string): Promise<void> {
    const wait = { state: "visible", timeout: SHOWN_MS } as const;
    const menu = this.#page.getByRole("button", { name: /^Shape: / }).first();
    await menu.waitFor(wait);
    await menu.click();
    await this.#page.getByRole("menuitemradio", { name: outline, exact: true })
      .click({ timeout: SHOWN_MS });
    await this.#page.getByRole("button", { name: `Shape: ${outline}`, exact: true }).first()
      .waitFor(wait);
    await this.#page.mouse.move(2, 2, { steps: 3 });
  }

  /**
   * Undoes the last change by its key.
   */
  async undoes(): Promise<void> {
    await this.#page.keyboard.press("Control+z");
  }

  /**
   * Drags the lower right handle of the selected shape `by` pixels right.
   */
  async widens(by: number): Promise<void> {
    const { box } = await this.#still();
    const handle = {
      x: box.x + box.width + SELECTION_REACH,
      y: box.y + box.height + SELECTION_REACH,
    };
    await this.#page.mouse.move(handle.x, handle.y, { steps: 5 });
    await this.#page.mouse.down();
    await this.#page.mouse.move(handle.x + by, handle.y, { steps: 10 });
    await this.#page.mouse.up();
  }

  /**
   * Waits until the shape is drawn at least `times` as wide as it is high. Throws
   * `scenario.step.failed` when it is not in time.
   */
  async seesWider(times: number): Promise<void> {
    let ratio = 0;
    await this.#sees(async () => {
      const { box } = await this.#still();
      ratio = box.width / box.height;
      return ratio >= times;
    }, () => `The shape is drawn ${ratio.toFixed(2)} times as wide as it is high`);
  }

  /**
   * Opens find on the board and types `text`.
   */
  async searches(text: string): Promise<void> {
    await this.#page.keyboard.press("Control+f");
    await this.#page.getByRole("searchbox", { name: "Find on the board" })
      .waitFor({ state: "visible", timeout: SHOWN_MS });
    await this.#page.keyboard.type(text, { delay: 10 });
  }

  /**
   * Types `more` after what is searched for already.
   */
  async searchesOn(more: string): Promise<void> {
    await this.#page.keyboard.type(more, { delay: 10 });
  }

  /**
   * Types `percent` as the zoom level, and scrolls right until the shape's right edge is in view.
   */
  async zoomsTo(percent: number): Promise<void> {
    const page = this.#page;
    await page.getByRole("button", { name: /^\d+%$/ }).first().click({ timeout: SHOWN_MS });
    await page.getByRole("textbox", { name: "Zoom level", exact: true })
      .waitFor({ state: "visible", timeout: SHOWN_MS });
    await page.keyboard.press("Control+a");
    await page.keyboard.type(String(percent));
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: `${percent}%`, exact: true }).first()
      .waitFor({ state: "visible", timeout: SHOWN_MS });
    await page.keyboard.press("Escape");
    const middle = { x: 860, y: 466 };
    await page.mouse.move(middle.x, middle.y);
    const { box } = await this.#still();
    await page.mouse.wheel(Math.round(box.x + box.width - middle.x), 0);
    await page.mouse.move(2, 2, { steps: 3 });
    await this.#still();
    await this.seesNoLine();
  }

  /**
   * How the lines painted now lie against the shape, for a line of `kind`. The eight handles of a
   * selection cover its line where they touch it.
   */
  async #reads(kind: LineKind): Promise<LineReading> {
    const { box, outline } = await this.#still();
    const covered = kind === "selection" ? handlePlaces(box, SELECTION_REACH) : [];
    return readLine(await this.#painted(), outline, LINES[kind], covered);
  }

  /**
   * The pixels painted over the board now.
   */
  async #painted(): Promise<Point[]> {
    return pointsIn(JSON.parse(await this.#page.evaluate<string>(PAINTED_OVER)));
  }

  /**
   * Waits until the line of `kind` runs along the whole outline and no line is anywhere else. Throws
   * `scenario.step.failed` with what was painted instead when that does not come.
   */
  async seesLine(kind: LineKind): Promise<void> {
    let last: LineReading | null = null;
    await this.#sees(async () => {
      last = await this.#reads(kind);
      return last.followed >= WHOLE && last.astray === 0;
    }, () => {
      const followed = Math.round((last?.followed ?? 0) * 100);
      return `The ${kind} line runs along ${followed}% of the outline, and ` +
        `${last?.astray ?? 0} pixels of a line are away from it`;
    });
  }

  /**
   * Waits until nothing is painted over the board. Throws `scenario.step.failed` when something
   * stays.
   */
  async seesNoLine(): Promise<void> {
    let left = 0;
    await this.#sees(async () => {
      left = (await this.#painted()).length;
      return left === 0;
    }, () => `${left} pixels are still painted over the board`);
  }

  /**
   * Waits until a handle is on each corner of the shape's box.
   */
  async seesHandlesOnBox(): Promise<void> {
    let found = 0;
    await this.#sees(async () => {
      const { box } = await this.#still();
      found = handlesOnCorners(await this.#painted(), box, SELECTION_REACH);
      return found === 4;
    }, () => `${found} of the 4 corners of the shape's box have a handle`);
  }

  /**
   * Asks `holds` again until it does, and throws `scenario.step.failed` saying `what` when it does
   * not in time.
   */
  async #sees(holds: () => Promise<boolean>, what: () => string): Promise<void> {
    for (const until = Date.now() + SEEN_MS; Date.now() < until;) {
      if (await holds()) return;
      await this.#page.waitForTimeout(100);
    }
    throw new ScenarioError("scenario.step.failed", what());
  }

  /**
   * Whether the shape is drawn as an outline that passes through every place of `form.through` and
   * near none of `form.clear`, so a line that follows a wrong shape does not pass.
   */
  async isDrawnAs(form: Form): Promise<boolean> {
    const { box, outline } = await this.#still();
    const touches = ([across, down]: Point) => {
      const place = { x: box.x + box.width * across, y: box.y + box.height * down };
      return outline.some(([x, y]) => Math.hypot(x - place.x, y - place.y) <= TOUCHING);
    };
    return form.through.every(touches) && !form.clear.some(touches);
  }

  /**
   * Waits until the shape is drawn as `form`. Throws `scenario.step.failed` when it is not in time.
   */
  async seesForm(form: Form): Promise<void> {
    await this.#sees(() => this.isDrawnAs(form), () => "The shape is drawn as another outline");
  }

  /**
   * How far a large oval's edge is from its true curve at its worst, in pixels: the right edge in a
   * picture of the window, and the whole edge as the page draws it, since most of it is out of view.
   */
  async edgeError(): Promise<number> {
    const { box, outline } = await this.#still();
    const picture = await this.#window().stillPicture();
    return Math.max(
      curveError(picture, box, EDGE_ROWS.top, EDGE_ROWS.bottom),
      ovalError(outline, box) - ARC_DRAWN * Math.max(box.width, box.height) / 2,
    );
  }

  /**
   * Points just inside a large oval's right edge and waits until the hover line over that edge is
   * within `limit` pixels of the true curve. Throws `scenario.step.failed` when it is not in time.
   */
  async seesSmoothLine(limit: number): Promise<void> {
    const { box } = await this.#still();
    const right = box.x + box.width;
    await this.#page.mouse.move(right - INSIDE_EDGE, box.y + box.height / 2, { steps: 5 });
    let error = Infinity;
    await this.#sees(
      async () => {
        error = lineCurveError(await this.#painted(), box, EDGE_ROWS.top, EDGE_ROWS.bottom);
        return error <= limit;
      },
      () =>
        Number.isFinite(error)
          ? `The hover line is ${error.toFixed(2)} pixels off a true curve`
          : "The hover line is missing from part of the edge",
    );
  }
}
