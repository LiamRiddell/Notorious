/**
 * @module
 * What the scenarios about lines do to a board and see of it (#1831): a board of stickies and a
 * line, the zoom and the theme a person picks, the Line tool, and the marks round a line and a
 * block, read from a picture of the window.
 */
import type { CommandCall } from "@notorious/protocol";
import { eventually } from "#test-kit";
import { encodeHex } from "@std/encoding/hex";
import { join } from "@std/path";
import type { Picture } from "../../tools/smoke/pictureFile.ts";
import { boxOfBlock, type PageBox } from "../../tools/launchMedia/featureKit.ts";
import type { MediaPage } from "../../tools/launchMedia/playwrightLoader.ts";
import { ScenarioError } from "../runner/gherkin.ts";
import type { HandsPlace } from "../runner/hands.ts";
import { fitToScreen } from "../runner/richBoard.ts";
import {
  type Color,
  middleOfRing,
  middleOfStretch,
  type Place,
  type RoundMark,
  roundMarkAt,
} from "./markPixels.ts";

/**
 * The id of the first block.
 */
export const FIRST = "scenario-first";

/**
 * The id of the second block.
 */
export const SECOND = "scenario-second";

/**
 * The id of the line between the two blocks.
 */
export const LINE = "scenario-line";

/**
 * How wide and high the two blocks are and how far apart, in board units. At 25% zoom a block is
 * still wide enough to get handles, and at 400% both fit in the window with the line.
 */
const SIZE = 80;
const APART = 80;

/**
 * Where the middle of the line is put in the window. At 400% zoom the blocks then lie between the
 * toolbar and the edge of the board, and above the minimap.
 */
const STAGE_MIDDLE: Place = { x: 862, y: 466 };

/**
 * A place of the board with nothing on it at any zoom, where the pointer rests while a picture is
 * taken, so nothing is hovered.
 */
const REST: Place = { x: 700, y: 170 };

/**
 * How far outside a sticky its outline and the handles on it lie, in pixels at any zoom: the token
 * `selection-offset-outset` (ADR-0418).
 */
const OUTLINE_OUT = 16;

/**
 * How far from where it was sent a block may stand for the board to have arrived, in pixels.
 */
const ARRIVED = 2;

/**
 * The sum of red, green and blue over which a board's color is a light one: half of white.
 */
const LIGHT_SUM = 382;

/**
 * How far outside a side its dot is looked for, and the least it must measure, in pixels. An
 * outline of the same color is thinner.
 */
const DOT_WITHIN = 40;
const DOT_LEAST = 4;

/**
 * The four sides of a block, each with the way out of it.
 */
export const SIDES = {
  top: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
} as const;

/**
 * A side of a block.
 */
export type Side = keyof typeof SIDES;

/**
 * The handles of a line and those of a block, as they were painted.
 */
export interface HandlesSeen {
  readonly line: readonly RoundMark[];
  readonly block: readonly RoundMark[];
}

/**
 * Adds a sticky to the board, or a shape.
 */
function addsBlock(id: string, kind: "sticky" | "shape", x: number, text: string): CommandCall {
  const style = kind === "shape" ? { style: { shape: "rectangle", fill: "light_blue" } } : {};
  const block = { id, kind, x, y: 0, w: SIZE, h: SIZE, text, ...style };
  return { command: "board.block.add", input: { block } };
}

/**
 * The middle of the side `side` of `box`.
 */
export function middleOfSide(box: PageBox, side: Side): Place {
  const out = SIDES[side];
  return {
    x: box.x + box.width * (1 + out.x) / 2,
    y: box.y + box.height * (1 + out.y) / 2,
  };
}

/**
 * The color a CSS variable of the page is painted in, as a script that answers it as JSON.
 */
function paintedColor(name: string): string {
  return "JSON.stringify((() => { const canvas = document.createElement('canvas'); " +
    "canvas.width = canvas.height = 1; const context = canvas.getContext('2d'); " +
    "context.fillStyle = getComputedStyle(document.documentElement)" +
    `.getPropertyValue(${JSON.stringify(name)}).trim(); context.fillRect(0, 0, 1, 1); ` +
    "return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3); })())";
}

/**
 * Whether two pictures of the window show the same.
 */
function samePicture(one: Picture, other: Picture): boolean {
  return one.pixels.length === other.pixels.length &&
    one.pixels.every((value, at) => value === other.pixels[at]);
}

/**
 * The path of every file under `folder`.
 */
async function filesUnder(folder: string): Promise<string[]> {
  const paths: string[] = [];
  for await (const entry of Deno.readDir(folder)) {
    const path = join(folder, entry.name);
    if (entry.isDirectory) paths.push(...await filesUnder(path));
    else paths.push(path);
  }
  return paths;
}

/**
 * The hands of the scenarios about lines.
 */
export class LineMarks {
  readonly #place: HandsPlace;
  #zoom = 1;
  #whole: PageBox | null = null;
  #handles: HandlesSeen | null = null;
  #files: Map<string, string> | null = null;

  constructor(place: HandsPlace) {
    this.#place = place;
  }

  /**
   * The page of the person's window.
   */
  get #page(): MediaPage {
    return this.#place.window().page;
  }

  /**
   * Puts a sticky on the board and beside it, when `second` names one, another block.
   */
  async addsBlocks(second: "sticky" | "shape" | null): Promise<void> {
    const blocks = [addsBlock(FIRST, "sticky", 0, "Ask Anna")];
    if (second !== null) blocks.push(addsBlock(SECOND, second, SIZE + APART, "Book"));
    await this.#place.world.sets(blocks);
  }

  /**
   * Joins the first block to the second by a straight line, with `label` on it when there is one.
   */
  async joinsThem(label?: string): Promise<void> {
    const words = label === undefined ? {} : { label };
    const style = { shape: "straight", endCap: "none" };
    await this.#place.world.sets([
      {
        command: "board.connector.add",
        input: { id: LINE, from: FIRST, to: SECOND, style, ...words },
      },
    ]);
  }

  /**
   * Picks the theme called `name` on the Appearance page of Settings, and goes back to the board.
   */
  async picksTheme(name: "Light" | "Dark"): Promise<void> {
    const page = this.#page;
    await this.#place.window().opensSettings("Appearance");
    await page.getByRole("radio", { name, exact: true }).click({});
    await page.getByRole("button", { name: "Back", exact: true }).click({});
    await eventually(
      async () => {
        const [red, green, blue] = await this.colorOf("--canvas");
        return (red + green + blue > LIGHT_SUM) === (name === "Light");
      },
      `the ${name} theme`,
    );
    await page.getByRole("button", { name: "Fit to screen", exact: true })
      .waitFor({ state: "visible" });
    await this.#still();
  }

  /**
   * Shows the board at `percent`, typed in the zoom menu, with the middle of the two blocks in the
   * middle of the window.
   */
  async zoomsTo(percent: number): Promise<void> {
    await fitToScreen(this.#page);
    await this.#typesZoom(100);
    const box = await boxOfBlock(this.#page, FIRST);
    const middle = { x: box.x + SIZE + APART / 2, y: box.y + SIZE / 2 };
    await this.#rests();
    // A mouse wheel moves the board along one axis at a time.
    await this.#page.mouse.wheel(middle.x - STAGE_MIDDLE.x, 0);
    await this.#arrives((now) => now.x + SIZE + APART / 2 - STAGE_MIDDLE.x);
    await this.#page.mouse.wheel(0, middle.y - STAGE_MIDDLE.y);
    await this.#arrives((now) => now.y + SIZE / 2 - STAGE_MIDDLE.y);
    this.#whole = await boxOfBlock(this.#page, FIRST);
    if (percent !== 100) await this.#typesZoom(percent);
    this.#zoom = percent / 100;
  }

  /**
   * Waits until the first block, at 100% zoom, is where the board was moved to: `off` answers how
   * far it still is from there.
   */
  async #arrives(off: (now: PageBox) => number): Promise<void> {
    await eventually(
      async () => Math.abs(off(await boxOfBlock(this.#page, FIRST))) <= ARRIVED,
      "the board where it was moved to",
    );
    await this.#still();
  }

  /**
   * Types `percent` in the field of the zoom menu, and waits until the menu is closed and the zoom
   * button says so.
   */
  async #typesZoom(percent: number): Promise<void> {
    const { keyboard } = this.#page;
    const field = this.#page.getByRole("textbox", { name: "Zoom level" }).first();
    await this.#page.getByRole("button", { name: /^\d+%$/ }).first().click({});
    await field.click({});
    await keyboard.press("Control+a");
    await keyboard.type(`${percent}`);
    await keyboard.press("Enter");
    await this.#still();
    await keyboard.press("Escape");
    await field.waitFor({ state: "hidden" });
    await this.#page.getByRole("button", { name: `${percent}%`, exact: true }).first()
      .waitFor({ state: "visible" });
    await this.#still();
  }

  /**
   * Where the block `id` is in the window. It is worked out from where it was at 100%, since far
   * out a block is painted and is no element of the page.
   */
  async boxOf(id: string): Promise<PageBox> {
    if (this.#whole === null) return await boxOfBlock(this.#page, id);
    const board = await this.#boardMiddle();
    const x = this.#whole.x + (id === FIRST ? 0 : SIZE + APART);
    const size = SIZE * this.#zoom;
    return {
      x: board.x + (x - board.x) * this.#zoom,
      y: board.y + (this.#whole.y - board.y) * this.#zoom,
      width: size,
      height: size,
    };
  }

  /**
   * The middle of the board in the window, which stays where it is when the zoom changes.
   */
  async #boardMiddle(): Promise<Place> {
    const answer: unknown = JSON.parse(
      await this.#page.evaluate<string>(
        "JSON.stringify((() => { const box = [...document.querySelectorAll('canvas')]" +
          ".map((each) => each.getBoundingClientRect())" +
          ".sort((one, other) => other.width * other.height - one.width * one.height)[0]; " +
          "return box ? [box.x + box.width / 2, box.y + box.height / 2] : []; })())",
      ),
    );
    const [x, y]: unknown[] = Array.isArray(answer) ? answer : [];
    if (typeof x !== "number" || typeof y !== "number") {
      throw new ScenarioError("scenario.invalid", "The page shows no board");
    }
    return { x, y };
  }

  /**
   * The color the page paints the CSS variable `name` in.
   */
  async colorOf(name: string): Promise<Color> {
    const answer: unknown = JSON.parse(await this.#page.evaluate<string>(paintedColor(name)));
    const [red, green, blue]: unknown[] = Array.isArray(answer) ? answer : [];
    if (typeof red !== "number" || typeof green !== "number" || typeof blue !== "number") {
      throw new ScenarioError("scenario.invalid", `The page has no color ${name}`);
    }
    return [red, green, blue];
  }

  /**
   * Moves the pointer where nothing is.
   */
  async #rests(): Promise<void> {
    await this.#page.mouse.move(REST.x, REST.y, { steps: 8 });
  }

  /**
   * The window once it is still.
   */
  #still(): Promise<Picture> {
    return this.#place.window().stillPicture();
  }

  /**
   * Does `act` and answers the window once it shows something else than before and is still. Throws
   * when nothing changes, naming `what` a person would have seen.
   */
  async #changes(act: () => Promise<void>, what: string): Promise<Picture> {
    const before = await this.#still();
    await act();
    return await eventually(async () => {
      const now = await this.#still();
      return samePicture(before, now) ? null : now;
    }, what);
  }

  /**
   * Presses `at` with the mouse and rests the pointer, then answers the window with what the press
   * selected.
   */
  async #pressesAndLooks(at: Place): Promise<Picture> {
    await this.#rests();
    return await this.#changes(async () => {
      await this.#page.mouse.move(at.x, at.y, { steps: 8 });
      await this.#page.mouse.click(at.x, at.y, { delay: 60 });
      await this.#rests();
    }, "the marks of what was selected");
  }

  /**
   * Selects the line and looks at its end handles, then selects the first block and looks at the
   * two handles at the bottom corners of its outline. Each is read where only the empty board lies
   * round it: a line's ends beside the line, a corner outside the block.
   */
  async selectsLineThenBlock(): Promise<void> {
    const box = await this.boxOf(FIRST);
    const start = middleOfSide(box, "right");
    const end = middleOfSide(await this.boxOf(SECOND), "left");
    const withLine = await this.#pressesAndLooks({ x: (start.x + end.x) / 2, y: start.y });
    const line = [
      roundMarkAt(withLine, start, { from: 50, to: 70 }),
      roundMarkAt(withLine, end, { from: 110, to: 130 }),
    ];
    const withBlock = await this.#pressesAndLooks({
      x: box.x + box.width / 2,
      y: box.y + box.height / 2,
    });
    const bottom = box.y + box.height + OUTLINE_OUT;
    const right = box.x + box.width + OUTLINE_OUT;
    const edge = await this.colorOf("--handle-stroke");
    const corner = (x: number): Place => middleOfRing(withBlock, { x, y: bottom }, edge);
    const block = [
      roundMarkAt(withBlock, corner(right), { from: 35, to: 55 }),
      roundMarkAt(withBlock, corner(box.x - OUTLINE_OUT), { from: 125, to: 145 }),
    ];
    this.#handles = { line, block };
  }

  /**
   * The handles seen by `selectsLineThenBlock`. Throws `scenario.invalid` before it.
   */
  handlesSeen(): HandlesSeen {
    if (this.#handles === null) {
      throw new ScenarioError("scenario.invalid", "Nobody selected the line and then the sticky");
    }
    return this.#handles;
  }

  /**
   * Takes the Line tool with its key, and sees the rail show it in hand.
   */
  async takesLineTool(): Promise<void> {
    await this.#rests();
    await this.#changes(() => this.#page.keyboard.press("l"), "the Line tool in hand");
  }

  /**
   * Moves the pointer to the middle of the block `id`, in steps as a hand does, and sees the block
   * answer it.
   */
  async pointsAt(id: string): Promise<void> {
    const box = await this.boxOf(id);
    await this.#changes(
      () => this.#page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 24 }),
      "the block pointed at",
    );
  }

  /**
   * Presses on the first sticky and moves over the second one, the button still down. The pointer
   * ends clear of the block's middle and its sides, so no dot is under it.
   */
  async dragsOverSecond(): Promise<void> {
    await this.pointsAt(FIRST);
    const over = await this.boxOf(SECOND);
    const to = { x: over.x + over.width * 0.7, y: over.y + over.height * 0.3 };
    await this.#changes(async () => {
      await this.#page.mouse.down();
      await this.#page.mouse.move(to.x, to.y, { steps: 40 });
    }, "the line being drawn");
  }

  /**
   * Lets the mouse button go.
   */
  async letsGo(): Promise<void> {
    await this.#changes(() => this.#page.mouse.up(), "the line let go");
  }

  /**
   * The dot on the way from the side `side` of the block `id` outward, or null when none is
   * painted. `from` is how far outside the side the look starts: less than nothing is inside.
   */
  async dotBy(id: string, side: Side, from: number, to: number): Promise<Place | null> {
    const at = middleOfSide(await this.boxOf(id), side);
    const out = SIDES[side];
    const place = (far: number): Place => ({ x: at.x + out.x * far, y: at.y + out.y * far });
    return middleOfStretch(
      await this.#still(),
      place(from),
      place(to),
      await this.colorOf("--selection"),
      DOT_LEAST,
    );
  }

  /**
   * The dot outside the side `side` of the block `id`, clear of its edge.
   */
  dotOutside(id: string, side: Side): Promise<Place | null> {
    return this.dotBy(id, side, DOT_LEAST, DOT_WITHIN);
  }

  /**
   * How wide the round mark at `middle` is, in pixels, read in the part of it that points up and
   * right, clear of a line that runs into it from any side.
   */
  async widthAt(middle: Place): Promise<number> {
    const picture = await this.#still();
    return roundMarkAt(picture, middle, { from: -60, to: -30 }).across;
  }

  /**
   * Whether the middle of the block `id` is painted in the color of a dot.
   */
  async dotInMiddle(id: string): Promise<boolean> {
    const box = await this.boxOf(id);
    const y = box.y + box.height / 2;
    const found = middleOfStretch(
      await this.#still(),
      { x: box.x + box.width / 2 - DOT_WITHIN / 4, y },
      { x: box.x + box.width / 2 + DOT_WITHIN / 4, y },
      await this.colorOf("--selection"),
      DOT_LEAST,
    );
    return found !== null;
  }

  /**
   * Moves from the first sticky to the dot on its right, step by step over the gap between them,
   * and drags from there to the second sticky.
   */
  async dragsFromRightDot(): Promise<void> {
    await this.pointsAt(FIRST);
    const dot = await this.dotOutside(FIRST, "right");
    if (dot === null) throw new Error("The first sticky shows no dot on its right side");
    await this.#page.mouse.move(dot.x, dot.y, { steps: 40 });
    await this.#still();
    await this.#page.mouse.down();
    const over = await this.boxOf(SECOND);
    await this.#page.mouse.move(over.x + over.width / 2, over.y + over.height / 2, { steps: 40 });
    await this.letsGo();
    await eventually(
      async () => (await this.#place.world.boardNow()).connectors.length > 0,
      "the line on the board",
    );
  }

  /**
   * Where the label of the line is in the window, and the still window.
   */
  async label(): Promise<{ box: PageBox; picture: Picture }> {
    const picture = await this.#still();
    const answer: unknown = JSON.parse(
      await this.#page.evaluate<string>(
        `JSON.stringify([...document.querySelectorAll('[data-label-of="${LINE}"]')]` +
          ".map((each) => { const box = each.getBoundingClientRect(); " +
          "return [box.x, box.y, box.width, box.height]; })[0] ?? [])",
      ),
    );
    const [x, y, width, height]: unknown[] = Array.isArray(answer) ? answer : [];
    if (
      typeof x !== "number" || typeof y !== "number" || typeof width !== "number" ||
      typeof height !== "number"
    ) throw new Error("The line shows no label");
    return { box: { x, y, width, height }, picture };
  }

  /**
   * The path and the hash of every file in the vault's folder.
   */
  async #vaultFiles(): Promise<Map<string, string>> {
    const files = new Map<string, string>();
    for (const path of await filesUnder(join(this.#place.world.root, "Documents"))) {
      const hash = await crypto.subtle.digest("SHA-256", await Deno.readFile(path));
      files.set(path, encodeHex(hash));
    }
    return files;
  }

  /**
   * Remembers the vault's files as they are now.
   */
  async keepsFiles(): Promise<void> {
    this.#files = await this.#vaultFiles();
  }

  /**
   * The vault's files as they were kept and as they are now. Throws `scenario.invalid` when none
   * were kept.
   */
  async filesThenAndNow(): Promise<{ then: Map<string, string>; now: Map<string, string> }> {
    if (this.#files === null) {
      throw new ScenarioError("scenario.invalid", "Nobody kept the files of the vault");
    }
    return { then: this.#files, now: await this.#vaultFiles() };
  }

  /**
   * Opens the board and selects each of its lines, one after the other, as a window tells the core.
   */
  async selectsEachLine(): Promise<number> {
    const { world } = this.#place;
    const { connectors } = await world.boardNow();
    for (const { id } of connectors) {
      await this.#place.core().presence(world.board, null, [id]);
    }
    return connectors.length;
  }
}
