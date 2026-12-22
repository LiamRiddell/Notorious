/**
 * The board's preview picture on the page (#160, ADR-0264): where it is drawn for a camera, the
 * checks on what the core sends, the scale it is painted at, and the keeper that paints and saves
 * it once the board has loaded and has been quiet.
 */
import { assert, assertEquals } from "@std/assert";
import type { ImageSize } from "@notorious/canvas";
import type { BoardPreviewView } from "@notorious/protocol";
import {
  fittingCamera,
  keptPreview,
  PAINT_SIDE,
  previewPlacement,
  type PreviewPorts,
  previewScale,
  QUIET_MS,
} from "../src/boardPreview.ts";
import { PreviewKeeper } from "../src/boardPreview.ts";

const AREA = { x: -100, y: -50, w: 800, h: 400 };

/**
 * A preview as the core sends it.
 */
function preview(change: Record<string, unknown> = {}): unknown {
  return { look: "light", seq: 4, area: AREA, width: 64, height: 32, data: "AAAA", ...change };
}

Deno.test("preview placement: the area's corners as the camera puts them on screen", () => {
  assertEquals(previewPlacement(AREA, { x: -100, y: -50, zoom: 1 }), {
    left: 0,
    top: 0,
    width: 800,
    height: 400,
  });
  // Panned right and down by 100 and zoomed to half: the picture moves up and left, and shrinks.
  assertEquals(previewPlacement(AREA, { x: 0, y: 50, zoom: 0.5 }), {
    left: -50,
    top: -50,
    width: 400,
    height: 200,
  });
});

Deno.test("preview placement: a camera or area that cannot be drawn gives no placement", () => {
  const bad = [
    { x: Number.NaN, y: 0, zoom: 1 },
    { x: 0, y: Number.POSITIVE_INFINITY, zoom: 1 },
    { x: 0, y: 0, zoom: 0 },
    { x: 0, y: 0, zoom: -2 },
    { x: 0, y: 0, zoom: 1e-9 },
    { x: 0, y: 0, zoom: Number.NaN },
  ];
  for (const camera of bad) assertEquals(previewPlacement(AREA, camera), null);
  for (const area of [{ ...AREA, w: 0 }, { ...AREA, h: -1 }, { ...AREA, x: Number.NaN }]) {
    assertEquals(previewPlacement(area, { x: 0, y: 0, zoom: 1 }), null);
  }
});

Deno.test("fitting camera: the area is centered on the screen at the zoom that fits it whole", () => {
  const camera = fittingCamera(AREA, { width: 400, height: 400 });
  assertEquals(camera?.zoom, 0.5);
  // Its middle (300, 150) is the screen's middle: left edge is 300 - 200 / 0.5 ... checked back.
  const placed = previewPlacement(AREA, camera ?? { x: 0, y: 0, zoom: 1 });
  assertEquals(placed, { left: 0, top: 100, width: 400, height: 200 });
  assertEquals(fittingCamera(AREA, { width: 0, height: 400 }), null);
  assertEquals(fittingCamera({ ...AREA, w: 0 }, { width: 400, height: 400 }), null);
  assertEquals(fittingCamera(AREA, { width: Number.NaN, height: 400 }), null);
});

Deno.test("kept preview: what the core sends is checked again, and only this look is taken", () => {
  assert(keptPreview(preview(), "light") !== null);
  assertEquals(keptPreview(preview(), "dark"), null);
  const hostile: unknown[] = [
    null,
    undefined,
    "preview",
    [],
    preview({ look: "constructor" }),
    preview({ seq: -1 }),
    preview({ seq: 1.5 }),
    preview({ width: 0 }),
    preview({ width: 5_000 }),
    preview({ area: null }),
    preview({ area: { x: 0, y: 0, w: 0, h: 1 } }),
    preview({ area: { x: Number.NaN, y: 0, w: 1, h: 1 } }),
    preview({ data: "" }),
    preview({ data: "<img src=x onerror=alert(1)>" }),
    preview({ data: 7 }),
  ];
  for (const value of hostile) assertEquals(keptPreview(value, "light"), null);
});

Deno.test("preview scale: the longest side with its room is painted at 640 pixels, never enlarged", () => {
  const big = previewScale({ w: 10_000, h: 4_000 });
  assert(big < 0.1);
  // A board that is 10,000 wide, with its room, comes out 640 pixels across.
  assert(Math.abs(big * (10_000 + 2 * 40) - PAINT_SIDE) < 40 * big * 2 + 1);
  assertEquals(previewScale({ w: 100, h: 100 }), 1);
  assertEquals(previewScale({ w: 0, h: 0 }), 1);
  assertEquals(previewScale({ w: Number.NaN, h: 5 }), 1);
  // A picture that came out too large is painted at half, then a quarter.
  assertEquals(previewScale({ w: 100, h: 100 }, 1), 0.5);
  assertEquals(previewScale({ w: 100, h: 100 }, 2), 0.25);
  assert(previewScale({ w: Number.POSITIVE_INFINITY, h: 1 }) > 0);
});

/**
 * A keeper over a clock held by hand and a painter that records what it is asked.
 */
function keeperOn(options: {
  seq?: () => number;
  ready?: () => boolean;
  look?: () => "light" | "dark";
  paint?: (shrink: number) => Promise<{ png: Blob; size: ImageSize } | null>;
  save?: (preview: BoardPreviewView) => Promise<boolean>;
}) {
  // The clock is held by hand: a timer runs when a test fires it.
  const timers: { run: () => void; ms: number; live: boolean }[] = [];
  const saved: BoardPreviewView[] = [];
  const painted: number[] = [];
  const size: ImageSize = {
    width: 64,
    height: 32,
    scale: 0.1,
    area: AREA,
    scaledDown: false,
  };
  const ports: PreviewPorts = {
    ready: options.ready ?? (() => true),
    seq: options.seq ?? (() => 4),
    look: options.look ?? (() => "light"),
    paint: options.paint ?? ((shrink) => {
      painted.push(shrink);
      return Promise.resolve({ png: new Blob([new Uint8Array(100)]), size });
    }),
    encode: () => Promise.resolve("AAAA"),
    save: options.save ?? ((view) => {
      saved.push(view);
      return Promise.resolve(true);
    }),
    later: (run, ms) => {
      const timer = { run, ms, live: true };
      timers.push(timer);
      return () => void (timer.live = false);
    },
  };
  const fire = async () => {
    const due = timers.filter((timer) => timer.live);
    for (const timer of due) {
      timer.live = false;
      timer.run();
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { keeper: new PreviewKeeper(ports), timers, saved, painted, fire };
}

Deno.test("preview keeper: a board that has been quiet is painted once and saved with its counter", async () => {
  const { keeper, timers, saved, fire } = keeperOn({});
  keeper.changed();
  keeper.changed();
  keeper.changed();
  // A change restarts the wait: only the last timer is live.
  assertEquals(timers.filter((timer) => timer.live).length, 1);
  assertEquals(timers[0]?.ms, QUIET_MS);
  await fire();
  assertEquals(saved.length, 1);
  assertEquals(saved[0]?.seq, 4);
  assertEquals(saved[0]?.look, "light");
  assertEquals(saved[0]?.area, AREA);
  // Nothing changed since: asking again saves nothing.
  keeper.changed();
  await fire();
  assertEquals(saved.length, 1);
});

Deno.test("preview keeper: the preview kept before this open is not painted again until the board changes", async () => {
  let seq = 9;
  const { keeper, saved, fire } = keeperOn({ seq: () => seq });
  keeper.keptAt(9, "light");
  keeper.changed();
  await fire();
  assertEquals(saved, [], "the counter is the kept one");
  seq = 10;
  keeper.changed();
  await fire();
  assertEquals(saved.map((view) => view.seq), [10]);
  // The other look was never kept.
  const dark = keeperOn({ seq: () => 9, look: () => "dark" });
  dark.keeper.keptAt(9, "light");
  dark.keeper.changed();
  await dark.fire();
  assertEquals(dark.saved.length, 1);
});

Deno.test("preview keeper: nothing is painted before the board is loaded or after it closes", async () => {
  let ready = false;
  const { keeper, saved, painted, fire } = keeperOn({ ready: () => ready });
  keeper.changed();
  await fire();
  assertEquals(painted, []);
  ready = true;
  keeper.changed();
  keeper.close();
  await fire();
  assertEquals([painted, saved], [[], []]);
  keeper.changed();
  await fire();
  assertEquals(painted, []);
});

Deno.test("preview keeper: a change while painting throws the picture away and paints again", async () => {
  let release = () => {};
  let first = true;
  let seq = 1;
  const { keeper, saved, painted, fire } = keeperOn({
    seq: () => seq,
    paint: (shrink) => {
      painted.push(shrink);
      const size: ImageSize = { width: 8, height: 8, scale: 1, area: AREA, scaledDown: false };
      const result = { png: new Blob([new Uint8Array(10)]), size };
      if (!first) return Promise.resolve(result);
      first = false;
      return new Promise((resolve) => release = () => resolve(result));
    },
  });
  keeper.changed();
  await fire();
  // The picture is being painted when the board changes.
  seq = 2;
  keeper.changed();
  release();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(saved, [], "the picture of the older board is not saved");
  await fire();
  assertEquals(saved.map((view) => view.seq), [2]);
});

Deno.test("preview keeper: a picture past the core's limits is painted again smaller, then given up", async () => {
  const seen: number[] = [];
  const big: ImageSize = { width: 2_000, height: 900, scale: 1, area: AREA, scaledDown: false };
  const { keeper, saved, fire } = keeperOn({
    paint: (shrink) => {
      seen.push(shrink);
      return Promise.resolve({
        png: new Blob([new Uint8Array(10)]),
        size: shrink < 2 ? big : { ...big, width: 500, height: 250 },
      });
    },
  });
  keeper.changed();
  await fire();
  assertEquals(seen, [0, 1, 2]);
  assertEquals(saved.length, 1);
  assertEquals(saved[0]?.width, 500);
  // A picture that stays too heavy at every scale is never sent.
  const heavy = keeperOn({
    paint: () =>
      Promise.resolve({
        png: new Blob([new Uint8Array(600 * 1024)]),
        size: { width: 8, height: 8, scale: 1, area: AREA, scaledDown: false },
      }),
  });
  heavy.keeper.changed();
  await heavy.fire();
  assertEquals(heavy.saved, []);
});

Deno.test("preview keeper: a painter or a core that fails costs the preview, never the board", async () => {
  const throwing = keeperOn({
    paint: () => Promise.reject(new DOMException("no canvas", "InvalidStateError")),
  });
  throwing.keeper.changed();
  await throwing.fire();
  assertEquals(throwing.saved, []);
  const empty = keeperOn({ paint: () => Promise.resolve(null) });
  empty.keeper.changed();
  await empty.fire();
  assertEquals(empty.saved, []);
  // A disk that was full: not saved now, tried again at the next change.
  let accept = false;
  const full = keeperOn({
    save: (view) => {
      if (accept) full.saved.push(view);
      return Promise.resolve(accept);
    },
  });
  full.keeper.changed();
  await full.fire();
  assertEquals(full.saved, []);
  accept = true;
  full.keeper.changed();
  await full.fire();
  assertEquals(full.saved.length, 1);
});
