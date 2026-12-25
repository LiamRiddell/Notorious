/**
 * @module
 * Tests that a press on a block just selected reaches the block while the context toolbar comes in
 * beside it (#4431): a bar selected afresh is placed once, at the size its own sections give it,
 * never at the size it had with nothing selected; a bar that changes sides, or whose way to the next
 * block runs over it, comes in at its new place and never slides across what is selected; a bar
 * beside the selection still glides, one that stays where it is stands still, and one pinned over a
 * selection larger than the window never blinks as blocks join and leave it; and the person who
 * clears the selection, asks for the bar from the keyboard or closes the board while the bar waits
 * to be measured finds it right. That a pinned bar takes a press where it lies is #4535.
 *
 * The bar's place is read as the page draws it: its written transform, or the slide running over it.
 * Its style gives a transform back as a browser does, in the browser's own spelling.
 */
import { assert, assertAlmostEquals, assertEquals, assertFalse, assertGreater } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import type { Point, Rect } from "@notorious/canvas";
import { CanvasInsets } from "../src/canvasInsets.ts";
import {
  ContextToolbarPresenter,
  enterFrames,
  GLIDE_MS,
  type ToolbarElement,
  type ToolbarHost,
} from "../src/contextToolbarPresenter.ts";
import { sceneToolbarHost } from "../src/toolbarWiring.ts";

/**
 * A new window of 1,440 by 900 as the fault was met in it: the canvas, the chrome over it with the
 * one-time wheel banner under the islands, and the selection line of the first sticky.
 */
const WINDOW = { width: 1_152, height: 852 };
const RAIL: Rect = { x: 8, y: 198, w: 48, h: 456 };
const BOARD_NAME: Rect = { x: 8, y: 8, w: 235, h: 48 };
const WHEEL_BANNER: Rect = { x: 354, y: 56, w: 500, h: 48 };
const STICKY: Rect = { x: 124, y: 164, w: 232, h: 232 };

/**
 * How wide the bar is with nothing selected (More alone) and with a sticky's sections, and its
 * height, as the window drew them.
 */
const EMPTY_WIDTH = 48;
const STICKY_WIDTH = 597;
const BAR_HEIGHT = 48;

/**
 * One animation the presenter started on the bar.
 */
interface Motion {
  readonly frames: Keyframe[];
  readonly started: number;
  readonly duration: number;
  canceled: boolean;
}

/**
 * The bar's style as a browser keeps it: a transform reads back in the browser's spelling, a unit
 * on every length and six digits to a number, so it is rarely the text that was written.
 */
class BrowserStyle {
  visibility = "";
  #transform = "";
  get transform(): string {
    return this.#transform;
  }
  set transform(written: string) {
    this.#transform = written.replaceAll(
      /(-?[\d.]+)(?:px)?(?=[,)])/g,
      (_length, value: string) => `${Number(Number(value).toPrecision(6))}px`,
    );
  }
}

/**
 * A page that draws the bar: its clock, what waits for a layout and what the bar was animated with.
 */
class DrawnPage {
  now = 0;
  reduced = false;
  readonly insets = new CanvasInsets();
  readonly motions: Motion[] = [];
  readonly attributes = new Map<string, string>();
  readonly element: ToolbarElement = {
    style: new BrowserStyle(),
    setAttribute: (name, value) => void this.attributes.set(name, value),
    animate: (frames, options) => {
      const duration = typeof options === "number" ? options : Number(options.duration);
      const motion = { frames, started: this.now, duration, canceled: false };
      this.motions.push(motion);
      return { cancel: () => (motion.canceled = true) };
    },
  };
  #waiting: (() => void)[] = [];
  readonly host: ToolbarHost = {
    viewport: () => WINDOW,
    neighbors: () => [],
    origin: () => ({ x: 0, y: 0 }),
    later: () => () => {},
    laidOut: (callback) => {
      this.#waiting.push(callback);
      return () => {
        this.#waiting = this.#waiting.filter((each) => each !== callback);
      };
    },
    now: () => this.now,
    reducedMotion: () => this.reduced,
  };
  readonly presenter = new ContextToolbarPresenter(this.host, this.insets);
  #width = 0;

  constructor() {
    this.presenter.attach(this.element);
    this.laysOut(EMPTY_WIDTH);
  }

  /**
   * The frame's layout with the bar `width` wide: its size is told when it changed, as a
   * `ResizeObserver` does, and then what waited for the layout runs.
   */
  laysOut(width: number): void {
    if (width !== this.#width) this.presenter.sized(width, BAR_HEIGHT);
    this.#width = width;
    const due = this.#waiting;
    this.#waiting = [];
    for (const callback of due) callback();
  }

  /**
   * One frame after `ids` were selected: the scene reports the selection at `frame`, then the bar is
   * laid out with its sections, `width` wide.
   */
  selects(ids: readonly string[], frame: Rect | null, width: number = STICKY_WIDTH): void {
    this.presenter.selectionChanged(ids);
    this.presenter.selectionFrame(frame);
    this.laysOut(width);
  }

  /**
   * The slides the bar was given: animations of its transform.
   */
  slides(): Motion[] {
    return this.motions.filter((motion) => motion.frames[0]?.["transform"] !== undefined);
  }

  /**
   * The bar as it is drawn now: where a slide has it, else where it was written.
   */
  drawn(): Rect {
    const running = this.slides().findLast((motion) =>
      !motion.canceled && this.now < motion.started + motion.duration
    );
    const { width: w, height: h } = { width: this.#width, height: BAR_HEIGHT };
    if (running === undefined) return { ...pointOf(this.element.style.transform), w, h };
    const [first, last] = running.frames.map((frame) => pointOf(String(frame["transform"])));
    assert(first !== undefined && last !== undefined, "a slide has two frames");
    const share = (this.now - running.started) / running.duration;
    return {
      x: first.x + (last.x - first.x) * share,
      y: first.y + (last.y - first.y) * share,
      w,
      h,
    };
  }
}

/**
 * The point a `translate3d` of the presenter writes.
 */
function pointOf(transform: string): Point {
  const [x, y] = [...transform.matchAll(/(-?[\d.]+)px/g)].map((match) => Number(match[1]));
  return { x: x ?? Number.NaN, y: y ?? Number.NaN };
}

/**
 * Whether two rectangles share some area.
 */
function overlaps(one: Rect, other: Rect): boolean {
  return one.x < other.x + other.w && other.x < one.x + one.w &&
    one.y < other.y + other.h && other.y < one.y + one.h;
}

/**
 * Reads the bar for `GLIDE_MS` from now, a frame at a time, and says at how many of them it lay over
 * `selection`, where a press on the block would have met it.
 */
function framesOver(page: DrawnPage, selection: Rect): number {
  let over = 0;
  for (let moment = 0; moment <= GLIDE_MS; moment += 8) {
    if (overlaps(page.drawn(), selection)) over++;
    page.now += 8;
  }
  return over;
}

/**
 * The page of the fault: a new window with its chrome and the wheel banner over the board.
 */
function newWindow(): DrawnPage {
  const page = new DrawnPage();
  page.insets.register("rail", { rect: RAIL, edge: "left" });
  page.insets.register("board", { rect: BOARD_NAME, edge: "none" });
  page.insets.register("banners", { rect: WHEEL_BANNER, edge: "none" });
  return page;
}

Deno.test("toolbar press: a block just selected gets the bar once, at its own sections' size (#4431)", () => {
  const page = newWindow();
  // 48 wide it would fit above, beside the banner; with the sticky's sections it only fits below.
  page.selects(["sticky"], STICKY);
  const { placements, side, rect } = page.presenter.state();
  assertEquals(placements, 1, "placed once");
  assertEquals(side, "below");
  assertEquals(rect?.w, STICKY_WIDTH);
  assertEquals(page.slides(), [], "it slides from nowhere");
  assertEquals(page.motions.map((motion) => motion.frames), [enterFrames("below")]);
  assertEquals(framesOver(page, STICKY), 0, "a second press reaches the sticky at every moment");
});

Deno.test("toolbar press: a bar already the right size is still shown (#4431)", () => {
  const page = newWindow();
  page.selects(["sticky"], STICKY);
  page.selects([], null, EMPTY_WIDTH);
  // Nothing about its size changes, so no size is told: only the layout answers.
  page.selects(["dot"], { x: 500, y: 400, w: 60, h: 60 }, EMPTY_WIDTH);
  assert(page.presenter.state().visible);
  assertEquals(page.presenter.state().side, "above");
});

Deno.test("toolbar press: a bar that changes sides comes in on its new side, never across the block (#4431)", () => {
  const page = new DrawnPage();
  page.selects(["sticky"], { ...STICKY, y: 300 });
  assertEquals(page.presenter.state().side, "above");
  page.now += 1_000;
  // Someone else moves it up to where the bar only fits below.
  const moved = { ...STICKY, y: 40 };
  page.presenter.selectionFrame(moved);
  assertEquals(page.presenter.state().side, "below");
  assertEquals(page.slides(), []);
  assertEquals(page.motions.at(-1)?.frames, enterFrames("below"), "as when it first shows");
  assertEquals(framesOver(page, moved), 0);
});

Deno.test("toolbar press: chrome that arrives over the bar sends it to the other side with no slide (#4431)", () => {
  const page = new DrawnPage();
  page.selects(["sticky"], STICKY);
  assertEquals(page.presenter.state().side, "above");
  page.now += 1_000;
  page.insets.register("banners", { rect: { ...WHEEL_BANNER, x: 70, w: 900 }, edge: "none" });
  assertEquals(page.presenter.state().side, "below");
  assertEquals(framesOver(page, STICKY), 0);
});

Deno.test("toolbar press: the bar never crosses the next block selected, wherever it is (#4431)", () => {
  const first = { x: 480, y: 360, w: 120, h: 120 };
  let glided = 0;
  let cameIn = 0;
  for (let column = 0; column < 9; column++) {
    for (let row = 0; row < 7; row++) {
      const page = new DrawnPage();
      page.selects(["first"], first, 300);
      page.now += 1_000;
      const next = { x: 20 + column * 120, y: 10 + row * 115, w: 120, h: 120 };
      page.selects(["next"], next, 300);
      if (page.slides().length > 0) glided++;
      else cameIn++;
      assertEquals(framesOver(page, next), 0, `over the block at column ${column}, row ${row}`);
    }
  }
  // Both ways are met, so neither half of the rule is empty.
  assertGreater(glided, 10, "beside or above the next block it glides as designed");
  assertGreater(cameIn, 10, "past the next block it comes in");
});

Deno.test("toolbar press: to the block beside it the bar glides, over its dots and not over it (#4431)", () => {
  const page = new DrawnPage();
  page.selects(["sticky"], { x: 416, y: 266, w: 252, h: 232 });
  page.now += 1_000;
  // A note whose header reaches higher than the sticky, so the bar starts level with its dots.
  const note = { x: 12, y: 230, w: 320, h: 252 };
  page.selects(["note"], note, 700);
  assertEquals(page.slides().length, 1);
  assertEquals(framesOver(page, note), 0);
});

Deno.test("toolbar press: a change of side stops a glide still running (#4431)", () => {
  const page = new DrawnPage();
  page.selects(["one"], { x: 300, y: 400, w: 120, h: 120 }, 300);
  page.selects(["two"], { x: 700, y: 400, w: 120, h: 120 }, 300);
  assertEquals(page.slides().length, 1, "one block to the next beside it glides");
  page.now += GLIDE_MS / 4;
  const moved = { x: 700, y: 20, w: 120, h: 120 };
  page.presenter.selectionFrame(moved);
  assertEquals(page.presenter.state().side, "below");
  assertEquals(page.slides().map((motion) => motion.canceled), [true]);
  assertEquals(framesOver(page, moved), 0, "the old glide no longer draws it");
});

Deno.test("toolbar press: hidden in mid-glide and shown again, it is where it goes at once (#4431)", () => {
  const page = new DrawnPage();
  page.selects(["one"], { x: 300, y: 400, w: 120, h: 120 }, 300);
  page.selects(["two"], { x: 700, y: 400, w: 120, h: 120 }, 300);
  page.now += GLIDE_MS / 4;
  page.presenter.menuOpen(true);
  page.presenter.menuOpen(false);
  const { rect } = page.presenter.state();
  assertEquals(page.drawn().x, rect?.x);
});

Deno.test("toolbar press: the same blocks moved by someone else carry the bar along as before (#4431)", () => {
  const page = new DrawnPage();
  page.selects(["one"], { x: 300, y: 400, w: 120, h: 120 }, 300);
  page.now += 1_000;
  // The block glides with it over the same time, so a move past the bar's own place is a glide too.
  page.presenter.selectionFrame({ x: 300, y: 250, w: 120, h: 120 });
  assertEquals(page.slides().length, 1);
  assertEquals(page.motions.length, 2, "its first enter and the glide");
});

Deno.test("toolbar press: pinned over a tall block, it never slides from one end to the other (#4431)", () => {
  const page = new DrawnPage();
  const tall = { x: 200, y: -500, w: 700, h: 3_000 };
  page.selects(["note"], tall);
  assertEquals(page.presenter.state().side, "pinned");
  const top = page.drawn().y;
  page.now += 1_000;
  // The caret goes to a line under the bar, which leaves for the other end.
  page.presenter.editing({ x: 500, y: top + 10, w: 0, h: 20 });
  assertGreater(page.drawn().y, WINDOW.height / 2, "at the other end at once");
  assertEquals(page.slides(), []);
  assertEquals(page.motions.at(-1)?.frames, enterFrames("pinned"));
});

/**
 * Runs `body` on a display with `ratio` device pixels to a CSS pixel, and puts the ratio back.
 */
function atPixelRatio(ratio: number, body: () => void): void {
  const before = Object.getOwnPropertyDescriptor(globalThis, "devicePixelRatio");
  Object.defineProperty(globalThis, "devicePixelRatio", { configurable: true, value: ratio });
  try {
    body();
  } finally {
    if (before === undefined) Reflect.deleteProperty(globalThis, "devicePixelRatio");
    else Object.defineProperty(globalThis, "devicePixelRatio", before);
  }
}

/**
 * Many stickies chosen together at 100%, more than the window shows: the bar is pinned over them.
 */
const PAST_THE_WINDOW: Rect = { x: 100, y: -400, w: 952, h: 1_640 };

Deno.test("toolbar press: pinned in one place, it stands still as blocks join and leave (#4431)", () => {
  // Wide as here its place at 150% is 277.333 pixels in, which the browser shortens.
  for (const [ratio, written] of [[1, 277], [1.5, 832 / 3], [2, 277]] as const) {
    atPixelRatio(ratio, () => {
      const page = new DrawnPage();
      page.selects(["one", "two", "three"], PAST_THE_WINDOW, 598);
      assertEquals(page.presenter.state().side, "pinned");
      assertAlmostEquals(page.drawn().x, written, 0.001);
      const [motions, drawn] = [page.motions.length, page.drawn()];
      for (const ids of [["one", "two"], ["one", "two", "three"], ["three"]]) {
        page.now += 1_000;
        page.selects(ids, PAST_THE_WINDOW, 598);
        assertEquals(page.motions.length, motions, `${ids} at ${ratio}: no motion at all`);
        assertEquals(page.drawn(), drawn);
      }
    });
  }
});

Deno.test("toolbar press: pinned, it goes along its end with the selection and never blinks (#4431)", () => {
  const narrower = { ...PAST_THE_WINDOW, w: 700 };
  // The width of the bar before and after the last column of blocks leaves the selection.
  for (const [before, after] of [[598, 598], [598, 420], [420, 598], [420, 900]] as const) {
    const page = new DrawnPage();
    page.selects(["one", "two"], PAST_THE_WINDOW, before);
    const from = page.drawn();
    page.now += 1_000;
    page.selects(["one"], narrower, after);
    const to = page.presenter.state().rect;
    assert(to !== null);
    assertEquals(page.motions.length - page.slides().length, 1, "only its first enter");
    // What it covers on its way it covered before or covers at rest.
    const [left, right] = [Math.min(from.x, to.x), Math.max(from.x + from.w, to.x + to.w)];
    for (let moment = 0; moment <= GLIDE_MS; moment += 8) {
      const { x, w } = page.drawn();
      assert(x >= left && x + w <= right, `${before} to ${after}: ${x} at ${moment} ms`);
      page.now += 8;
    }
    assertEquals(page.drawn(), to);
  }
});

Deno.test("toolbar press: pinned over the next tall block past a gap, it comes in there (#4431)", () => {
  const page = new DrawnPage();
  page.selects(["left"], { x: 70, y: -500, w: 300, h: 3_000 }, 200);
  page.now += 1_000;
  // A press between the two places, in the bar's row, is the block's.
  page.selects(["right"], { x: 400, y: -500, w: 700, h: 3_000 }, 200);
  assertEquals(page.presenter.state().side, "pinned");
  assertEquals(page.slides(), []);
  assertEquals(page.motions.at(-1)?.frames, enterFrames("pinned"));
});

Deno.test("toolbar press: between two blocks one above the other, it glides through the gap (#4431)", () => {
  const upper = { x: 400, y: 10, w: 200, h: 200 };
  const lower = { x: 400, y: 380, w: 200, h: 200 };
  for (const [first, next] of [[upper, lower], [lower, upper]] as const) {
    const page = new DrawnPage();
    page.selects(["first"], first);
    const { side } = page.presenter.state();
    page.now += 1_000;
    page.selects(["next"], next);
    assertEquals(
      [side, page.presenter.state().side].toSorted(),
      ["above", "below"],
      "below the upper block and above the lower one",
    );
    assertEquals(page.slides().length, 1);
    assertEquals(page.motions.length, 2, "its first enter and the glide");
    const started = page.now;
    assertEquals(framesOver(page, next), 0);
    page.now = started;
    assertEquals(framesOver(page, first), 0);
  }
});

Deno.test("toolbar press: told its place again in mid-glide, it glides on (#4431)", () => {
  const page = new DrawnPage();
  page.selects(["one"], { x: 300, y: 400, w: 120, h: 120 }, 300);
  const next = { x: 700, y: 400, w: 120, h: 120 };
  page.selects(["two"], next, 300);
  page.now += GLIDE_MS / 4;
  const drawn = page.drawn();
  page.presenter.selectionFrame({ ...next });
  assertEquals(page.slides().map((motion) => motion.canceled), [false]);
  assertEquals(page.drawn(), drawn);
});

Deno.test("toolbar press: reduced motion places it once and moves nothing (#4431)", () => {
  const page = newWindow();
  page.reduced = true;
  page.selects(["sticky"], STICKY);
  assertEquals(page.presenter.state().placements, 1);
  page.insets.register("banners", null);
  page.presenter.selectionFrame({ ...STICKY, y: 500 });
  assertEquals(page.motions, []);
  assertEquals(pointOf(page.element.style.transform).y, page.presenter.state().rect?.y);
});

Deno.test("toolbar press: a selection cleared while the bar waits never shows it (#4431)", () => {
  const page = newWindow();
  page.presenter.selectionChanged(["sticky"]);
  page.presenter.selectionFrame(STICKY);
  assertFalse(page.presenter.state().visible, "it waits to be measured");
  page.presenter.selectionChanged([]);
  page.presenter.selectionFrame(null);
  page.laysOut(EMPTY_WIDTH);
  assertFalse(page.presenter.state().visible);
  assertEquals(page.presenter.state().placements, 0);
});

Deno.test("toolbar press: a shown bar leaves at once with its selection, waiting or not (#4431)", () => {
  const page = newWindow();
  page.selects(["sticky"], STICKY);
  page.presenter.selectionChanged([]);
  page.presenter.selectionFrame(null);
  assertFalse(page.presenter.state().visible, "before the frame is laid out");
});

Deno.test("toolbar press: many selections inside one frame place it once (#4431)", () => {
  const page = newWindow();
  for (let count = 0; count < 50; count++) page.presenter.selectionChanged([`block-${count}`]);
  page.selects(["sticky"], STICKY);
  assertEquals(page.presenter.state().placements, 1);
});

Deno.test("toolbar press: asked for from the keyboard, it shows at once while it waits (#4431)", () => {
  const page = newWindow();
  page.presenter.keyboardOnly(true);
  page.presenter.selectionChanged(["sticky"]);
  page.presenter.selectionFrame(STICKY);
  page.presenter.summon();
  assert(page.presenter.state().visible, "its first control can take the keyboard now");
  page.laysOut(STICKY_WIDTH);
  assertEquals(page.presenter.state().side, "below");
  assertEquals(framesOver(page, STICKY), 0);
});

Deno.test("toolbar press: a bar taken away or a board closed while it waits does nothing more (#4431)", () => {
  for (const leave of ["bar", "board"] as const) {
    const page = newWindow();
    page.presenter.selectionChanged(["sticky"]);
    page.presenter.selectionFrame(STICKY);
    if (leave === "bar") page.presenter.attach(null);
    else page.presenter.close();
    page.laysOut(STICKY_WIDTH);
    page.presenter.selectionChanged(["another"]);
    page.laysOut(EMPTY_WIDTH);
    assertFalse(page.presenter.state().visible, leave);
    assertEquals(page.presenter.state().placements, 0, leave);
  }
});

Deno.test("toolbar press: a size that is no number while it waits hides it, never throws (#4431)", () => {
  for (const edge of NUMERIC_EDGES.filter((each) => !(each > 0 && Number.isFinite(each)))) {
    const page = newWindow();
    page.presenter.selectionChanged(["sticky"]);
    page.presenter.selectionFrame(STICKY);
    page.laysOut(edge);
    assertFalse(page.presenter.state().visible, String(edge));
  }
});

/**
 * Runs `body` with the page's frame clock and its resize observers in hand: `frame` runs what waits
 * for a frame, `layout` tells every observer, in the order they were made.
 */
function withPage(
  body: (page: { frame(): void; layout(): void; observing(): number }) => void,
): void {
  const names = ["requestAnimationFrame", "cancelAnimationFrame", "ResizeObserver", "document"];
  // What the test runner's own page has under these names is put back when the body is done.
  const before = names.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
  let callbacks = new Map<number, () => void>();
  let asked = 0;
  const observers = new Set<FakeObserver>();
  class FakeObserver {
    readonly tell: () => void;
    constructor(tell: () => void) {
      this.tell = tell;
    }
    observe(): void {
      observers.add(this);
    }
    disconnect(): void {
      observers.delete(this);
    }
  }
  // In the order of `names`.
  const values = [
    (callback: () => void) => (callbacks.set(++asked, callback), asked),
    (id: number) => void callbacks.delete(id),
    FakeObserver,
    { documentElement: {} },
  ];
  names.forEach((name, index) =>
    Object.defineProperty(globalThis, name, { configurable: true, value: values[index] })
  );
  try {
    body({
      frame: () => {
        const due = callbacks;
        callbacks = new Map();
        for (const callback of due.values()) callback();
      },
      layout: () => {
        for (const observer of [...observers]) observer.tell();
      },
      observing: () => observers.size,
    });
  } finally {
    names.forEach((name, index) => {
      const known = before[index];
      if (known === undefined) Reflect.deleteProperty(globalThis, name);
      else Object.defineProperty(globalThis, name, known);
    });
  }
}

Deno.test("toolbar press: the page answers once the next frame is laid out, and only once (#4431)", () => {
  withPage(({ frame, layout, observing }) => {
    let answers = 0;
    sceneToolbarHost(() => null, () => null).laidOut(() => answers++);
    layout();
    assertEquals(answers, 0, "a layout before the frame is not the one asked for");
    frame();
    assertEquals(answers, 0, "the frame's own work comes first");
    layout();
    layout();
    assertEquals(answers, 1);
    assertEquals(observing(), 0, "nothing is left observing");
  });
});

Deno.test("toolbar press: a wait taken back answers never, before the frame or after it (#4431)", () => {
  withPage(({ frame, layout, observing }) => {
    let answers = 0;
    const host = sceneToolbarHost(() => null, () => null);
    host.laidOut(() => answers++)();
    frame();
    layout();
    const stop = host.laidOut(() => answers++);
    frame();
    stop();
    layout();
    assertEquals(answers, 0);
    assertEquals(observing(), 0);
  });
});
