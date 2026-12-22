/**
 * @module
 * The canvas end strip (agent chat step 3): a dock or an undock lays the screen out once and
 * resizes the renderer once however many requests come, the card is clipped and the camera
 * refit meanwhile, a second request hurries the first, a person's own camera is kept, and a port
 * that fails never stops the strip. Hostile: widths that are not numbers, a request while the
 * board closes, a camera moved by the person during the refit, a window that refuses the room.
 */
import { assert, assertAlmostEquals, assertEquals, assertFalse } from "@std/assert";
import type { Camera } from "../src/camera.ts";
import { EndStrip, type EndStripMotion, type EndStripPorts } from "../src/endStrip.ts";

const MOTION: EndStripMotion = { reduced: false, clipMs: 200, glideMs: 400 };

/**
 * A canvas and a window as the strip sees them, with every call recorded.
 */
class Fake {
  width = 1000;
  readonly height = 600;
  camera: Camera = { x: 0, y: 0, zoom: 1 };
  gliding = false;
  resizes = 0;
  failures: unknown[] = [];
  calls: string[] = [];
  clips: (number | null)[] = [];
  glides: Camera[] = [];
  commits: (number | null)[] = [];
  motion: EndStripMotion = MOTION;
  rtl = false;
  /**
   * What the window grants of a width, or null to grant what is asked.
   */
  grant: ((width: number) => number) | null = null;
  commitFails = false;
  /**
   * A renderer that never resizes to the layout, as a hidden screen's does.
   */
  frozen = false;
  clipThrows = false;
  timers: { run: () => void; ms: number; live: boolean }[] = [];
  drawn = true;

  ports(): EndStripPorts {
    return {
      size: () => this.drawn ? { width: this.width, height: this.height } : null,
      camera: () => this.drawn ? this.camera : null,
      focus: () => ({ selection: null, content: null }),
      gliding: () => this.gliding,
      glide: (camera) => {
        this.glides.push(camera);
        this.calls.push("glide");
        this.gliding = true;
      },
      setCamera: (camera) => {
        this.camera = camera;
        this.gliding = false;
        this.calls.push("setCamera");
      },
      clip: (pixels) => {
        this.clips.push(pixels);
        this.calls.push("clip");
        if (this.clipThrows) throw new Error("clip broke");
      },
      commit: (width) => {
        this.commits.push(width);
        this.calls.push("commit");
        if (this.commitFails) return Promise.reject(new Error("layout broke"));
        const taken = width === null ? 0 : this.grant === null ? width : this.grant(width);
        const before = this.laid;
        this.laid = taken;
        // The renderer resizes once for a layout that changed.
        if (taken !== before) {
          this.resizes++;
          if (!this.frozen) this.width += before - taken;
        }
        return Promise.resolve(taken);
      },
      motion: () => this.motion,
      rtl: () => this.rtl,
      later: (run, ms) => {
        const timer = { run, ms, live: true };
        this.timers.push(timer);
        return () => {
          timer.live = false;
        };
      },
      failed: (error) => this.failures.push(error),
    };
  }

  laid = 0;

  /**
   * Lets queued microtasks and promises run.
   */
  async settle(): Promise<void> {
    for (let turn = 0; turn < 10; turn++) await Promise.resolve();
  }

  /**
   * Runs every timer that is waiting, as the time passing does.
   */
  async elapse(): Promise<void> {
    await this.settle();
    const due = this.timers.filter((timer) => timer.live);
    for (const timer of due) {
      timer.live = false;
      timer.run();
    }
    await this.settle();
  }
}

Deno.test("end strip: a dock clips the card, glides to the refit and lays out once", async () => {
  const fake = new Fake();
  const strip = new EndStrip(fake.ports());
  assert(strip.reserve(400));
  await fake.settle();
  // Nothing is resized while the card is clipped and the camera glides.
  assertEquals(fake.clips, [400]);
  assertEquals(fake.resizes, 0);
  assertEquals(fake.glides.length, 1);
  assertEquals(fake.glides[0]?.zoom, 0.6);
  await fake.elapse();
  assertEquals(fake.commits, [400]);
  assertEquals(fake.resizes, 1);
  assertEquals(fake.clips, [400, null]);
  assertEquals(strip.held, 400);
  assertEquals(fake.camera, fake.glides[0]);
});

Deno.test("end strip: reduced motion is one resize and the camera in one frame", async () => {
  const fake = new Fake();
  fake.motion = { reduced: true, clipMs: 0, glideMs: 0 };
  const strip = new EndStrip(fake.ports());
  strip.reserve(300, { animate: true });
  await fake.settle();
  assertEquals(fake.clips, [null]);
  assertEquals(fake.glides, []);
  assertEquals(fake.resizes, 1);
  assertEquals(fake.timers.length, 0);
  assertEquals(fake.camera.zoom, 0.7);
});

Deno.test("end strip: animate false does it in one frame too", async () => {
  const fake = new Fake();
  const strip = new EndStrip(fake.ports());
  strip.reserve(250, { animate: false });
  await fake.settle();
  assertEquals(fake.glides, []);
  assertEquals(fake.resizes, 1);
  assertEquals(strip.held, 250);
});

Deno.test("end strip: a burst of requests in one turn costs one resize, the last width", async () => {
  const fake = new Fake();
  const strip = new EndStrip(fake.ports());
  for (let width = 100; width <= 500; width += 10) strip.reserve(width);
  await fake.elapse();
  assertEquals(fake.commits, [500]);
  assertEquals(fake.resizes, 1);
});

Deno.test("end strip: the same width again changes nothing", async () => {
  const fake = new Fake();
  const strip = new EndStrip(fake.ports());
  strip.reserve(400);
  await fake.elapse();
  const commits = fake.commits.length;
  strip.reserve(400);
  await fake.elapse();
  assertEquals(fake.commits.length, commits);
  assertEquals(fake.resizes, 1);
});

Deno.test("end strip: a second request ends the first at its end state", async () => {
  const fake = new Fake();
  const strip = new EndStrip(fake.ports());
  strip.reserve(300);
  await fake.settle();
  // The first is mid-animation: nothing laid out yet.
  assertEquals(fake.commits, []);
  strip.reserve(500);
  await fake.elapse();
  assertEquals(fake.commits, [300, 500]);
  assertEquals(strip.held, 500);
  assertEquals(fake.resizes, 2);
});

Deno.test("end strip: an undock resizes once at the start, opens the clip and goes back", async () => {
  const fake = new Fake();
  fake.camera = { x: 40, y: 20, zoom: 0.8 };
  const home = fake.camera;
  const strip = new EndStrip(fake.ports());
  strip.reserve(400);
  await fake.elapse();
  fake.calls = [];
  fake.clips = [];
  assert(strip.release());
  await fake.settle();
  // The layout comes first, while the strip is still covered.
  assertEquals(fake.calls[0], "commit");
  assertEquals(fake.commits.at(-1), null);
  assertEquals(fake.clips[0], 400);
  assertEquals(fake.resizes, 2);
  await fake.elapse();
  assertEquals(fake.camera, home);
  assertEquals(fake.clips.at(-1), null);
  assertEquals(strip.held, 0);
});

Deno.test("end strip: an undock keeps the view the person moved to while docked", async () => {
  const fake = new Fake();
  const strip = new EndStrip(fake.ports());
  strip.reserve(400);
  await fake.elapse();
  fake.camera = { x: 900, y: 700, zoom: 0.6 };
  strip.release();
  await fake.elapse();
  // Not the camera remembered at docking: the person's view, refit to the wider canvas.
  assert(fake.camera.x !== 0 || fake.camera.y !== 0);
  assertEquals(fake.camera.zoom, 1);
});

Deno.test("end strip: a camera the person moved during the refit is kept", async () => {
  const fake = new Fake();
  const strip = new EndStrip(fake.ports());
  strip.reserve(400);
  await fake.settle();
  // The person grabbed the board: the glide stopped away from where it was going.
  fake.gliding = false;
  const theirs = { x: 123, y: 456, zoom: 0.9 };
  fake.camera = theirs;
  await fake.elapse();
  assertEquals(fake.resizes, 1);
  assertEquals(fake.camera, theirs);
});

Deno.test("end strip: in a right to left language the camera follows the start's move", async () => {
  const fake = new Fake();
  fake.rtl = true;
  const strip = new EndStrip(fake.ports());
  strip.reserve(400);
  await fake.elapse();
  const target = fake.glides[0];
  assert(target !== undefined);
  assertEquals(fake.camera.x, target.x + 400 / target.zoom);
});

Deno.test("end strip: widths that are not widths are refused", async () => {
  const fake = new Fake();
  const strip = new EndStrip(fake.ports());
  for (const width of [0, -1, -0, Number.NaN, Infinity, -Infinity]) {
    assertFalse(strip.reserve(width));
  }
  await fake.elapse();
  assertEquals(fake.commits, []);
  assertEquals(strip.held, 0);
});

Deno.test("end strip: a strip as wide as the canvas or wider is refused, so no column is drawn over the board", async () => {
  const fake = new Fake();
  const strip = new EndStrip(fake.ports());
  assertFalse(strip.reserve(1000));
  assertFalse(strip.reserve(5000));
  await fake.elapse();
  assertEquals(fake.commits, []);
  assertEquals(fake.resizes, 0);
  // With a strip held the room is what the canvas shows and the strip together.
  strip.reserve(400);
  await fake.elapse();
  assertFalse(strip.reserve(1000));
  assert(strip.reserve(900));
});

Deno.test("end strip: a request that hurries a glide still on its way ends at the target, never mistaken for the person's move", async () => {
  const fake = new Fake();
  const strip = new EndStrip(fake.ports());
  strip.reserve(300);
  await fake.settle();
  // The glide is half way and still flying when a second request hurries the first.
  fake.camera = { x: 10, y: 10, zoom: 0.85 };
  fake.gliding = true;
  strip.reserve(500);
  await fake.elapse();
  assertEquals(fake.commits[0], 300);
  assertEquals(fake.resizes, 2);
  assertEquals(strip.held, 500);
});

Deno.test("end strip: a person's pan at the moment of a hurry is kept", async () => {
  const fake = new Fake();
  const strip = new EndStrip(fake.ports());
  strip.reserve(300);
  await fake.settle();
  // The glide was cut short by the person's own pan: not flying, and not at the target.
  const theirs = { x: 77, y: 88, zoom: 0.9 };
  fake.camera = theirs;
  fake.gliding = false;
  strip.release();
  await fake.elapse();
  assertEquals(fake.commits[0], 300);
  assertEquals(fake.camera.zoom !== 0.7, true);
});

Deno.test("end strip: a board that is not drawn refuses", () => {
  const fake = new Fake();
  fake.drawn = false;
  const strip = new EndStrip(fake.ports());
  assertFalse(strip.reserve(300));
});

Deno.test("end strip: releasing with nothing held changes nothing", async () => {
  const fake = new Fake();
  const strip = new EndStrip(fake.ports());
  assert(strip.release());
  await fake.elapse();
  assertEquals(fake.commits, []);
  assertEquals(fake.resizes, 0);
});

Deno.test("end strip: a closed strip refuses, stops what runs and gives the room back", async () => {
  const fake = new Fake();
  const strip = new EndStrip(fake.ports());
  strip.reserve(400);
  await fake.elapse();
  strip.reserve(200);
  await fake.settle();
  strip.close();
  await fake.elapse();
  assertFalse(strip.reserve(300));
  assertFalse(strip.release());
  assertEquals(fake.commits.at(-1), null);
  assertEquals(strip.held, 0);
  strip.close();
});

Deno.test("end strip: closing mid-animation never lays out afterward", async () => {
  const fake = new Fake();
  const strip = new EndStrip(fake.ports());
  strip.reserve(400);
  await fake.settle();
  strip.close();
  await fake.elapse();
  assertEquals(fake.commits, []);
  assertEquals(fake.resizes, 0);
});

Deno.test("end strip: a board that closes while the layout waits never reads its canvas again", async () => {
  const fake = new Fake();
  const ports = fake.ports();
  let closed = false;
  // The renderer of a closed board is gone: reading its size throws, as Pixi's screen does.
  const strip = new EndStrip({
    ...ports,
    size: () => {
      if (closed) throw new TypeError("Cannot read properties of null (reading 'screen')");
      return ports.size();
    },
    commit: async (width) => {
      const taken = await ports.commit(width);
      closed = true;
      strip.close();
      return taken;
    },
  });
  strip.reserve(400);
  await fake.elapse();
  await fake.elapse();
  assertEquals(fake.failures, []);
  assertEquals(strip.held, 0);
});

Deno.test("end strip: a window that refuses the room puts the camera and the card back", async () => {
  const fake = new Fake();
  fake.camera = { x: 5, y: 6, zoom: 1.5 };
  const home = fake.camera;
  fake.grant = () => 0;
  const strip = new EndStrip(fake.ports());
  strip.reserve(400);
  await fake.elapse();
  assertEquals(strip.held, 0);
  assertEquals(fake.camera, home);
  assertEquals(fake.clips.at(-1), null);
});

Deno.test("end strip: a window that grants less holds what it granted", async () => {
  const fake = new Fake();
  fake.grant = (width) => Math.min(width, 280);
  const strip = new EndStrip(fake.ports());
  strip.reserve(400);
  await fake.elapse();
  assertEquals(strip.held, 280);
  assertEquals(fake.resizes, 1);
});

Deno.test("end strip: a window that changed size during the glide lands on a camera refit to the canvas it has (#3092)", async () => {
  const fake = new Fake();
  const strip = new EndStrip(fake.ports());
  strip.reserve(400);
  await fake.settle();
  const glided = fake.glides[0];
  assertEquals(glided?.zoom, 0.6);
  // The window grows by 200 while the card glides: the canvas after the dock is 800, not 600.
  fake.width = 1200;
  await fake.elapse();
  assertEquals(fake.width, 800);
  assertAlmostEquals(fake.camera.zoom, 0.8, 1e-9);
});

Deno.test("end strip: a grant narrower than asked refits to the room it gave", async () => {
  const fake = new Fake();
  fake.grant = (width) => Math.min(width, 280);
  const strip = new EndStrip(fake.ports());
  strip.reserve(400);
  await fake.elapse();
  assertEquals(fake.width, 720);
  assertAlmostEquals(fake.camera.zoom, 0.72, 1e-9);
});

Deno.test("end strip: a canvas that cannot be read after the commit keeps the camera the glide made", async () => {
  const fake = new Fake();
  const strip = new EndStrip(fake.ports());
  strip.reserve(400);
  await fake.settle();
  const glided = fake.glides[0];
  fake.drawn = false;
  await fake.elapse();
  assertEquals(fake.camera.zoom, glided?.zoom);
});

Deno.test("end strip: a renderer that did not resize to the layout leaves the camera the glide made", async () => {
  const fake = new Fake();
  fake.frozen = true;
  const strip = new EndStrip(fake.ports());
  strip.reserve(400);
  await fake.elapse();
  assertEquals(fake.resizes, 1);
  assertEquals(fake.camera, fake.glides[0]);
});

Deno.test("end strip: a pan during the layout's own wait is kept, not overwritten (#3092)", async () => {
  for (const animate of [true, false]) {
    const fake = new Fake();
    const ports = fake.ports();
    const commit = ports.commit;
    const theirs: Camera = { x: 77, y: 88, zoom: 0.7 };
    // The person pans and zooms while the window lays itself out.
    ports.commit = async (width) => {
      fake.gliding = false;
      fake.camera = theirs;
      return await commit(width);
    };
    const strip = new EndStrip(ports);
    strip.reserve(400, { animate });
    await fake.elapse();
    assertEquals(fake.camera, theirs, `animate ${animate}`);
  }
});

Deno.test("end strip: reduced motion refits to a changed canvas in one frame", async () => {
  const fake = new Fake();
  fake.motion = { ...MOTION, reduced: true };
  const ports = fake.ports();
  const commit = ports.commit;
  // The window grows while it lays itself out.
  ports.commit = async (width) => {
    fake.width = 1200;
    return await commit(width);
  };
  const strip = new EndStrip(ports);
  strip.reserve(400);
  await fake.elapse();
  assertEquals(fake.width, 800);
  assertAlmostEquals(fake.camera.zoom, 0.8, 1e-9);
});

Deno.test("end strip: in a right to left language a changed canvas is refit and the start's move kept", async () => {
  const fake = new Fake();
  fake.rtl = true;
  const strip = new EndStrip(fake.ports());
  strip.reserve(400);
  await fake.settle();
  fake.width = 1200;
  await fake.elapse();
  assertEquals(fake.width, 800);
  assertAlmostEquals(fake.camera.zoom, 0.8, 1e-9);
  assert(Number.isFinite(fake.camera.x));
});

Deno.test("end strip: a camera the person took over is not refit to a changed canvas", async () => {
  const fake = new Fake();
  const strip = new EndStrip(fake.ports());
  strip.reserve(400);
  await fake.settle();
  // The person grabbed the board (the glide stopped away from its target) and the window grew.
  fake.gliding = false;
  const theirs: Camera = { x: 55, y: 66, zoom: 0.9 };
  fake.camera = theirs;
  fake.width = 1200;
  await fake.elapse();
  assertEquals(fake.camera, theirs);
});

Deno.test("end strip: a layout that fails is reported, the card is shown whole and it carries on", async () => {
  const fake = new Fake();
  fake.commitFails = true;
  const strip = new EndStrip(fake.ports());
  strip.reserve(400);
  await fake.elapse();
  assertEquals(fake.failures.length, 1);
  assertEquals(fake.clips.at(-1), null);
  assertEquals(strip.held, 0);
  fake.commitFails = false;
  strip.reserve(300);
  await fake.elapse();
  assertEquals(strip.held, 300);
});

Deno.test("end strip: a clip that throws is reported and the dock still lands", async () => {
  const fake = new Fake();
  fake.clipThrows = true;
  const strip = new EndStrip(fake.ports());
  strip.reserve(400);
  await fake.elapse();
  assert(fake.failures.length >= 1);
  assertEquals(strip.held, 400);
  assertEquals(fake.resizes, 1);
});
