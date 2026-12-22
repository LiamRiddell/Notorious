/**
 * @module
 * The end strip across a round trip of its width (#3745): the room a docked chat takes is cut and
 * put back, as a window narrowing and widening does, and the board it ends on keeps every block
 * inside the room beside the strip, with the kept margin, whichever way the moves ran into each
 * other. The scene here is a model: the canvas is as wide as the window less the laid out strip,
 * and the blocks the refit keeps in view are the ones the camera shows.
 */
import { assert } from "@std/assert";
import type { Camera } from "../src/camera.ts";
import { EndStrip, type EndStripMotion, type EndStripPorts } from "../src/endStrip.ts";
import { KEEP_MARGIN } from "../src/endStripRefit.ts";

const MOTION: EndStripMotion = { reduced: false, clipMs: 200, glideMs: 400 };
let WINDOW_WIDTH = 1264;
const HEIGHT = 700;

interface Block {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * A scene and a window as the strip's ports see them: every move is real, timers are run by hand.
 */
class Model {
  laid = 0;
  /**
   * The most the window grants a strip: a window narrowing cuts it under a request in flight.
   */
  room = Infinity;
  /**
   * Whether the renderer's resize is slow: a commit answers only when `flush` runs, with the
   * width it was granted when it was made, as the page's own port does.
   */
  lazy = false;
  /**
   * What the canvas reads after the first commit, when the renderer's answer is not the layout's:
   * null for no canvas, a width for another (zero, negative, the width it had before).
   */
  afterCommit: { width: number } | null | undefined = undefined;
  committed = false;
  pending: (() => void)[] = [];
  camera: Camera;
  glidingTo: Camera | null = null;
  clip = 0;
  timers: { run: () => void; live: boolean }[] = [];
  readonly blocks: readonly Block[];

  constructor(blocks: readonly Block[], camera: Camera) {
    this.blocks = blocks;
    this.camera = camera;
  }

  /**
   * The window's room for a strip changes: a strip held wider is cut to it at once, with no
   * request from the strip, as a window narrowing does.
   */
  cut(room: number): void {
    this.room = room;
    this.laid = Math.min(this.laid, room);
  }

  get width(): number {
    return WINDOW_WIDTH - this.laid;
  }

  /**
   * The blocks the camera shows now, in whole or in part.
   */
  inView(): Block[] {
    const { x, y, zoom } = this.camera;
    const w = this.width / zoom;
    const h = HEIGHT / zoom;
    return this.blocks.filter((block) =>
      block.x < x + w && block.x + block.w > x && block.y < y + h && block.y + block.h > y
    );
  }

  /**
   * How far each block reaches past the room less the kept margin, in screen pixels; empty when
   * every block keeps it.
   */
  overhang(): number[] {
    const { x, zoom } = this.camera;
    return this.blocks.map((block) => {
      const left = (block.x - x) * zoom;
      const right = (block.x + block.w - x) * zoom;
      return Math.max(KEEP_MARGIN - left, right - (this.width - KEEP_MARGIN));
    }).filter((over) => over > 1);
  }

  ports(): EndStripPorts {
    // Every port is the page's own, over the model: the focus is the blocks the camera shows, and a
    // commit lays the strip out at once or, when `lazy`, only when the renderer's answer is flushed.
    return {
      size: () => {
        if (this.committed && this.afterCommit !== undefined) {
          return this.afterCommit === null
            ? null
            : { width: this.afterCommit.width, height: HEIGHT };
        }
        return { width: this.width, height: HEIGHT };
      },
      camera: () => this.camera,
      focus: () => {
        const seen = this.inView();
        if (seen.length === 0) return { selection: null, content: null };
        const left = Math.min(...seen.map((block) => block.x));
        const top = Math.min(...seen.map((block) => block.y));
        const right = Math.max(...seen.map((block) => block.x + block.w));
        const bottom = Math.max(...seen.map((block) => block.y + block.h));
        return { selection: null, content: { x: left, y: top, w: right - left, h: bottom - top } };
      },
      gliding: () => this.glidingTo !== null,
      glide: (camera) => {
        this.glidingTo = camera;
      },
      setCamera: (camera) => {
        this.camera = camera;
        this.glidingTo = null;
      },
      clip: (pixels) => {
        this.clip = pixels ?? 0;
      },
      commit: (width) => {
        this.laid = Math.min(width ?? 0, this.room);
        this.committed = true;
        const granted = this.laid;
        if (!this.lazy) return Promise.resolve(granted);
        return new Promise((resolve) => this.pending.push(() => resolve(granted)));
      },
      motion: () => MOTION,
      rtl: () => false,
      later: (run) => {
        const timer = { run, live: true };
        this.timers.push(timer);
        return () => {
          timer.live = false;
        };
      },
      failed: (error) => {
        throw error;
      },
    };
  }

  /**
   * The renderer resized: every commit waiting for it answers.
   */
  async flush(): Promise<void> {
    const waiting = this.pending;
    this.pending = [];
    for (const answer of waiting) answer();
    await this.settle();
  }

  async settle(): Promise<void> {
    for (let turn = 0; turn < 12; turn++) await Promise.resolve();
  }

  /**
   * Lets the time pass: the glide in flight ends where it was going, and every timer runs.
   */
  async elapse(): Promise<void> {
    await this.settle();
    for (let round = 0; round < 4; round++) {
      await this.flush();
      const due = this.timers.filter((timer) => timer.live);
      for (const timer of due) {
        timer.live = false;
        timer.run();
      }
      if (this.glidingTo !== null) {
        this.camera = this.glidingTo;
        this.glidingTo = null;
      }
      await this.settle();
    }
  }
}

/**
 * Cards, a frame and two stickies across the board, wider than the room a docked chat leaves.
 */
function board(): Block[] {
  return [
    { x: 0, y: 40, w: 1100, h: 320 },
    { x: 60, y: 80, w: 300, h: 220 },
    { x: 420, y: 80, w: 300, h: 220 },
    { x: 780, y: 60, w: 200, h: 120 },
    { x: 780, y: 200, w: 200, h: 120 },
  ];
}

function home(): Model {
  return new Model(board(), { x: -82, y: 0, zoom: 1 });
}

const DOCKED = 392;
const CUT = 294;

Deno.test("end strip: the room cut and put back leaves every block inside the room (#3745)", async () => {
  const model = home();
  const strip = new EndStrip(model.ports());
  strip.reserve(DOCKED);
  await model.elapse();
  assert(model.overhang().length === 0, `docked: ${model.overhang()}`);
  strip.reserve(CUT);
  await model.elapse();
  strip.reserve(DOCKED);
  await model.elapse();
  assert(strip.held === DOCKED);
  assert(model.overhang().length === 0, `restored: ${model.overhang()} at ${model.camera.zoom}`);
});

Deno.test("end strip: the room put back while the cut still glides leaves every block inside (#3745)", async () => {
  const model = home();
  const strip = new EndStrip(model.ports());
  strip.reserve(DOCKED);
  await model.elapse();
  strip.reserve(CUT);
  await model.settle();
  strip.reserve(DOCKED);
  await model.elapse();
  assert(strip.held === DOCKED);
  assert(model.overhang().length === 0, `restored mid glide: ${model.overhang()}`);
});

Deno.test("end strip: the room cut and put back twice in a burst leaves every block inside (#3745)", async () => {
  const model = home();
  const strip = new EndStrip(model.ports());
  strip.reserve(DOCKED);
  await model.elapse();
  for (let pass = 0; pass < 3; pass++) {
    strip.reserve(CUT);
    await model.settle();
    strip.reserve(DOCKED);
    await model.settle();
  }
  await model.elapse();
  assert(model.overhang().length === 0, `after a burst: ${model.overhang()}`);
});

/**
 * The camera a plain dock to `width` ends on, which every road to that room must end on.
 */
async function directDock(width: number): Promise<Camera> {
  const model = home();
  const strip = new EndStrip(model.ports());
  strip.reserve(width);
  await model.elapse();
  return model.camera;
}

Deno.test("end strip: the room cut under a dock in flight and put back ends where a plain dock ends (#3745)", async () => {
  const expected = await directDock(DOCKED);
  const model = home();
  const strip = new EndStrip(model.ports());
  strip.reserve(DOCKED);
  await model.settle();
  // The window narrows while the dock still glides: the window grants less than was asked.
  model.cut(CUT);
  strip.reserve(CUT);
  await model.settle();
  model.cut(Infinity);
  strip.reserve(DOCKED);
  await model.elapse();
  assert(strip.held === DOCKED);
  assert(model.overhang().length === 0, `overhang ${model.overhang()}`);
  assert(
    Math.abs(model.camera.zoom - expected.zoom) < 1e-6,
    `${model.camera.zoom} is not ${expected.zoom}`,
  );
  assert(Math.abs(model.camera.x - expected.x) < 1e-3, `${model.camera.x} is not ${expected.x}`);
});

Deno.test("end strip: a cut and a restore with time between them end where a plain dock ends (#3745)", async () => {
  const expected = await directDock(DOCKED);
  const model = home();
  const strip = new EndStrip(model.ports());
  strip.reserve(DOCKED);
  await model.elapse();
  model.cut(CUT);
  strip.reserve(CUT);
  await model.elapse();
  model.cut(Infinity);
  strip.reserve(DOCKED);
  await model.elapse();
  assert(
    Math.abs(model.camera.zoom - expected.zoom) < 1e-6,
    `${model.camera.zoom} is not ${expected.zoom}`,
  );
});

Deno.test("end strip: the room cut while a dock waits for the renderer does not count its width twice (#3745)", async () => {
  const expected = await directDock(DOCKED);
  const model = home();
  model.lazy = true;
  const strip = new EndStrip(model.ports());
  strip.reserve(DOCKED);
  await model.settle();
  // The dock's layout is laid and its commit waits for the renderer; the window narrows then.
  model.timers.forEach((timer) => timer.run());
  await model.settle();
  model.cut(CUT);
  strip.reserve(CUT);
  await model.elapse();
  model.cut(Infinity);
  strip.reserve(DOCKED);
  await model.elapse();
  assert(strip.held === DOCKED, `held ${strip.held}`);
  assert(model.overhang().length === 0, `overhang ${model.overhang()}`);
  assert(
    Math.abs(model.camera.zoom - expected.zoom) < 1e-6,
    `${model.camera.zoom} is not ${expected.zoom}`,
  );
});

Deno.test("end strip: a zoom the person set between the cut and the restore is not overridden (#3745)", async () => {
  const expected = await directDock(DOCKED);
  const model = home();
  const strip = new EndStrip(model.ports());
  strip.reserve(DOCKED);
  await model.elapse();
  model.cut(CUT);
  strip.reserve(CUT);
  await model.elapse();
  // The person zooms in on the board while the room is cut.
  const chosen = { ...model.camera, zoom: model.camera.zoom * 1.6 };
  model.camera = chosen;
  model.cut(Infinity);
  strip.reserve(DOCKED);
  await model.elapse();
  assert(strip.held === DOCKED);
  assert(Number.isFinite(model.camera.zoom) && model.camera.zoom > 0);
  // Not sent back to the plain dock's view: the zoom they chose, scaled by the room, is kept.
  assert(model.camera.zoom > expected.zoom * 1.3, `${model.camera.zoom} is the dock's own view`);
});

Deno.test("end strip: a pan by the person while the restore glides is kept (#3745)", async () => {
  const model = home();
  const strip = new EndStrip(model.ports());
  strip.reserve(DOCKED);
  await model.elapse();
  model.cut(CUT);
  strip.reserve(CUT);
  await model.elapse();
  model.cut(Infinity);
  strip.reserve(DOCKED);
  await model.settle();
  // Mid glide the person takes the camera and drags it to another place.
  const taken = { x: 300, y: 50, zoom: model.camera.zoom };
  model.camera = taken;
  model.glidingTo = null;
  await model.elapse();
  assert(strip.held === DOCKED);
  assert(Math.abs(model.camera.x - taken.x) < 80, `the pan was undone: ${model.camera.x}`);
});

Deno.test("end strip: a window resized while the room is cut leaves a camera that can be read (#3745)", async () => {
  const model = home();
  const strip = new EndStrip(model.ports());
  strip.reserve(DOCKED);
  await model.elapse();
  model.cut(CUT);
  strip.reserve(CUT);
  await model.elapse();
  const wide = WINDOW_WIDTH;
  try {
    WINDOW_WIDTH = 1000;
    model.cut(Infinity);
    strip.reserve(DOCKED);
    await model.elapse();
    assert(strip.held === DOCKED);
    const { x, y, zoom } = model.camera;
    assert([x, y, zoom].every(Number.isFinite) && zoom > 0);
  } finally {
    WINDOW_WIDTH = wide;
  }
});

/**
 * A guard only: this walk passes on the code before #3745 as well, because its interleavings seldom
 * put a cut between a commit and the renderer's answer (the test above does, and fails there). It
 * guards the end state, a plain dock's camera, against a later change; it is not the proof of the fix.
 */
Deno.test("end strip: guard only, a seeded walk of cuts and restores ends where a plain dock ends (#3745)", async () => {
  const expected = await directDock(DOCKED);
  // A fixed pseudo random walk over what runs between two requests, so a failure repeats.
  let seed = 7;
  const next = (limit: number): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % limit;
  };
  for (let run = 0; run < 60; run++) {
    const model = home();
    model.lazy = next(2) === 0;
    const strip = new EndStrip(model.ports());
    strip.reserve(DOCKED);
    for (let step = 0; step < 6; step++) {
      const pause = next(4);
      if (pause === 1) await model.settle();
      if (pause === 2) await model.flush();
      if (pause === 3) await model.elapse();
      const cutNow = step % 2 === 0;
      model.cut(cutNow ? CUT : Infinity);
      strip.reserve(cutNow ? CUT : DOCKED);
    }
    model.cut(Infinity);
    strip.reserve(DOCKED);
    await model.elapse();
    assert(strip.held === DOCKED, `run ${run}: held ${strip.held}`);
    assert(model.overhang().length === 0, `run ${run}: overhang ${model.overhang()}`);
    assert(
      Math.abs(model.camera.zoom - expected.zoom) < 1e-6,
      `run ${run}: ${model.camera.zoom} is not ${expected.zoom}`,
    );
  }
});

/**
 * Docks to `width` against a canvas the model reads as `afterCommit` once the layout is laid, and
 * answers the strip and the model.
 */
async function dockReadAs(afterCommit: { width: number } | null): Promise<[EndStrip, Model]> {
  const model = home();
  model.afterCommit = afterCommit;
  const strip = new EndStrip(model.ports());
  strip.reserve(DOCKED);
  await model.elapse();
  return [strip, model];
}

Deno.test("end strip: a canvas that cannot be read after a commit leaves the grant standing (#3745)", async () => {
  const [strip, model] = await dockReadAs(null);
  assert(strip.held === DOCKED, `held ${strip.held}`);
  assert(model.camera.zoom > 0 && Number.isFinite(model.camera.x));
});

Deno.test("end strip: a renderer that did not resize leaves the grant standing (#3745)", async () => {
  // The canvas reads as wide as it was before the commit: the renderer has not answered.
  const [strip] = await dockReadAs({ width: WINDOW_WIDTH });
  assert(strip.held === DOCKED, `held ${strip.held}`);
});

Deno.test("end strip: a canvas read of zero, negative or not a number never reaches the held width (#3745)", async () => {
  for (const width of [0, -50, Number.NaN, Number.POSITIVE_INFINITY]) {
    const [strip, model] = await dockReadAs({ width });
    assert(strip.held === DOCKED, `a read of ${width} made the held width ${strip.held}`);
    assert([model.camera.x, model.camera.y, model.camera.zoom].every(Number.isFinite));
  }
});

Deno.test("end strip: a window widened during the commit by more than the grant clamps to 0 and the next commit corrects it (#3745)", async () => {
  const wide = WINDOW_WIDTH;
  const model = home();
  model.lazy = true;
  const strip = new EndStrip(model.ports());
  try {
    strip.reserve(DOCKED);
    await model.settle();
    model.timers.forEach((timer) => timer.run());
    await model.settle();
    // The window widens by more than the strip's grant while the commit waits for the renderer.
    WINDOW_WIDTH = wide + DOCKED + 200;
    await model.flush();
    await model.elapse();
    // The canvas is wider than the whole room: the held width reads 0 while the layout holds 400.
    assert(strip.held === 0, `held ${strip.held}`);
    assert([model.camera.x, model.camera.y, model.camera.zoom].every(Number.isFinite));
    // The window goes back and the next request reads the canvas again.
    WINDOW_WIDTH = wide;
    strip.reserve(DOCKED);
    await model.elapse();
    const heldAfter: number = strip.held;
    assert(heldAfter === DOCKED, `after the next commit ${heldAfter}`);
    assert(model.overhang().length === 0, `overhang ${model.overhang()}`);
  } finally {
    WINDOW_WIDTH = wide;
  }
});
