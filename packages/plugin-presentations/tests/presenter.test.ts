/**
 * @module
 * Presenting the frames as slides (#235): the steps of a presentation over a fake scene. Zero
 * frames say so and start nothing; frames hidden or removed by someone else mid-presentation never
 * leave the screen on a frame that is gone; 500 frames step end to end; leaving puts back the
 * view and the selection; a window resized refits the slide.
 */
import { messageText } from "@notorious/app/plugin";
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import type { Camera, FrameRow, Rect } from "@notorious/app/plugin";
import { NO_FRAMES_TO_PRESENT, Presenter } from "../src/presenter.ts";
import type { PresentView } from "../src/presentation.ts";

/**
 * A scene of frames laid in a row, 100 by 60 each, 20 apart, with the view and selection a
 * presentation moves.
 */
class FakeScene {
  rows: FrameRow[] = [];
  rects = new Map<string, Rect>();
  camera: Camera = { x: 7, y: 8, zoom: 0.5 };
  selection: string[] = [];
  size = { width: 800, height: 600 };
  shown: PresentView | null | undefined;
  said: string[] = [];
  readonly presenter: Presenter;

  constructor(count: number, hidden: readonly number[] = []) {
    for (let at = 0; at < count; at++) this.add(`f${at}`, at, hidden.includes(at));
    this.presenter = new Presenter({
      frames: () => this.rows,
      rect: (id) => this.rects.get(id),
      viewport: () => this.size,
      camera: () => this.camera,
      setCamera: (camera) => {
        this.camera = camera;
      },
      selection: () => this.selection,
      select: (ids) => {
        this.selection = [...ids];
      },
    }, {
      publish: (view) => {
        this.shown = view;
      },
      say: (message) => void this.said.push(messageText(message)),
    });
  }

  add(id: string, at: number, hidden = false): void {
    this.rows.push({ id, name: `Slide ${at}`, depth: 0, level: null, hidden });
    this.rects.set(id, { x: at * 120, y: 0, w: 100, h: 60 });
  }

  remove(id: string): void {
    this.rows = this.rows.filter((row) => row.id !== id);
    this.rects.delete(id);
  }
}

Deno.test("presenter: a board with no frames says so and starts nothing", () => {
  const scene = new FakeScene(0);
  assertEquals(scene.presenter.start(), "no_frames");
  assertEquals(scene.said, [NO_FRAMES_TO_PRESENT]);
  assertEquals(scene.shown, undefined);
  assertEquals(scene.presenter.active, false);
  assertEquals(scene.camera, { x: 7, y: 8, zoom: 0.5 });
});

Deno.test("presenter: a board whose frames all hide their content has nothing to present", () => {
  const scene = new FakeScene(2, [0, 1]);
  assertEquals(scene.presenter.start(), "no_frames");
  assertEquals(scene.said, [NO_FRAMES_TO_PRESENT]);
});

Deno.test("presenter: it starts at the first slide, fits it and clears the selection", () => {
  const scene = new FakeScene(3);
  scene.selection = ["x1"];
  assertEquals(scene.presenter.start(), "started");
  assert(scene.presenter.active);
  assertEquals(scene.shown?.frame, "f0");
  assertEquals(scene.shown?.index, 0);
  assertEquals(scene.shown?.total, 3);
  assertEquals(scene.shown?.title, "Slide 0");
  assertEquals(scene.selection, []);
  // The frame (100 by 60) would fill the screen at 7.52 times; the board zooms to 4 at most.
  assertEquals(scene.camera.zoom, 4);
});

Deno.test("presenter: it starts at a named frame, and refuses one that is no slide", () => {
  const scene = new FakeScene(4, [2]);
  assertEquals(scene.presenter.start("f3"), "started");
  assertEquals(scene.shown?.index, 2, "the hidden frame before it is not counted");
  scene.presenter.leave();
  assertEquals(scene.presenter.start("f2"), "unknown_frame");
  assertEquals(scene.presenter.start("nobody"), "unknown_frame");
  assertEquals(scene.presenter.start("__proto__"), "unknown_frame");
  assertEquals(scene.said.length, 3);
  assertEquals(scene.presenter.active, false);
});

Deno.test("presenter: steps go on and back and are held at the ends", () => {
  const scene = new FakeScene(3);
  scene.presenter.start();
  scene.presenter.step(-1);
  assertEquals(scene.shown?.index, 0);
  scene.presenter.step(1);
  scene.presenter.step(1);
  scene.presenter.step(1);
  assertEquals(scene.shown?.frame, "f2");
  scene.presenter.step(-1);
  assertEquals(scene.shown?.frame, "f1");
});

Deno.test("presenter: go to takes a number from 1, held at the last, and the ends are one call", () => {
  const scene = new FakeScene(5);
  scene.presenter.start();
  scene.presenter.goTo(3);
  assertEquals(scene.shown?.frame, "f2");
  scene.presenter.goTo(1_000_000);
  assertEquals(scene.shown?.frame, "f4");
  scene.presenter.goTo(0);
  assertEquals(scene.shown?.frame, "f0");
  scene.presenter.goTo(Number.NaN);
  assertEquals(scene.shown?.frame, "f0");
  scene.presenter.end(true);
  assertEquals(scene.shown?.frame, "f4");
  scene.presenter.end(false);
  assertEquals(scene.shown?.frame, "f0");
});

Deno.test("presenter: steps do nothing when not presenting", () => {
  const scene = new FakeScene(3);
  scene.presenter.step(1);
  scene.presenter.goTo(2);
  scene.presenter.end(true);
  scene.presenter.refit();
  scene.presenter.refresh();
  scene.presenter.leave();
  assertEquals(scene.shown, undefined);
  assertEquals(scene.camera, { x: 7, y: 8, zoom: 0.5 });
});

Deno.test("presenter: leaving puts back the view and the selection it started from", () => {
  const scene = new FakeScene(3);
  scene.selection = ["f1", "gone"];
  scene.rects.set("f1", { x: 120, y: 0, w: 100, h: 60 });
  scene.presenter.start();
  scene.presenter.step(1);
  scene.presenter.leave();
  assertEquals(scene.shown, null);
  assertEquals(scene.camera, { x: 7, y: 8, zoom: 0.5 });
  // A block gone meanwhile is not selected again.
  assertEquals(scene.selection, ["f1"]);
  assertEquals(scene.presenter.active, false);
});

Deno.test("presenter: starting again keeps the view the first start remembered", () => {
  const scene = new FakeScene(3);
  scene.presenter.start();
  scene.presenter.step(1);
  scene.presenter.start("f2");
  scene.presenter.leave();
  assertEquals(scene.camera, { x: 7, y: 8, zoom: 0.5 });
});

Deno.test("presenter: a frame removed by someone else gives way to the next one", () => {
  const scene = new FakeScene(4);
  scene.presenter.start("f1");
  scene.remove("f1");
  scene.presenter.refresh();
  assertEquals(scene.shown?.frame, "f2");
  assertEquals(scene.shown?.index, 1);
  assertEquals(scene.shown?.total, 3);
  assert(scene.presenter.active);
});

Deno.test("presenter: the last frame removed leaves the last one on show", () => {
  const scene = new FakeScene(3);
  scene.presenter.start("f2");
  scene.remove("f2");
  scene.presenter.refresh();
  assertEquals(scene.shown?.frame, "f1");
  assertEquals(scene.shown?.total, 2);
});

Deno.test("presenter: every frame removed ends the presentation, saying why, and puts the view back", () => {
  const scene = new FakeScene(2);
  scene.presenter.start();
  scene.remove("f0");
  scene.remove("f1");
  scene.presenter.refresh();
  assertEquals(scene.shown, null);
  assertEquals(scene.presenter.active, false);
  assertEquals(scene.said, ["The frames being presented are gone"]);
  assertEquals(scene.camera, { x: 7, y: 8, zoom: 0.5 });
});

Deno.test("presenter: a frame that hides its content mid-presentation is skipped", () => {
  const scene = new FakeScene(3);
  scene.presenter.start("f1");
  scene.rows = scene.rows.map((each) => each.id === "f1" ? { ...each, hidden: true } : each);
  scene.presenter.refresh();
  assertEquals(scene.shown?.total, 2);
  assertEquals(scene.shown?.frame, "f2");
});

Deno.test("presenter: a frame moved or resized by someone else is fitted again", () => {
  const scene = new FakeScene(2);
  scene.presenter.start();
  const before = scene.camera;
  scene.rects.set("f0", { x: 500, y: 500, w: 400, h: 300 });
  scene.presenter.refresh();
  assert(scene.camera.zoom !== before.zoom);
  assertEquals(scene.shown?.frame, "f0");
});

Deno.test("presenter: a window resized refits the slide", () => {
  const scene = new FakeScene(1);
  scene.presenter.start();
  const first = scene.shown?.hole;
  scene.size = { width: 1600, height: 900 };
  scene.presenter.refit();
  assert(scene.shown?.hole.x !== first?.x);
  assertEquals(scene.shown?.index, 0);
});

Deno.test("presenter: 500 frames step from the first to the last and back", () => {
  const scene = new FakeScene(500);
  scene.presenter.start();
  assertEquals(scene.shown?.total, 500);
  for (let at = 0; at < 600; at++) scene.presenter.step(1);
  assertEquals(scene.shown?.frame, "f499");
  assertEquals(scene.shown?.index, 499);
  scene.presenter.goTo(250);
  assertEquals(scene.shown?.frame, "f249");
  for (let at = 0; at < 600; at++) scene.presenter.step(-1);
  assertEquals(scene.shown?.frame, "f0");
});

Deno.test("presenter: a presentation of a single frame stays on it", () => {
  const scene = new FakeScene(1);
  scene.presenter.start();
  scene.presenter.step(1);
  scene.presenter.step(-1);
  assertEquals(scene.shown?.index, 0);
  assertEquals(scene.shown?.total, 1);
});

Deno.test("presenter: a link to a slide shows it, and a link to anything else changes nothing", () => {
  const scene = new FakeScene(4, [2]);
  assertEquals(scene.presenter.showFrame("f1"), false, "nothing is presented yet");
  scene.presenter.start();
  assert(scene.presenter.showFrame("f3"));
  assertEquals(scene.shown?.index, 2, "the hidden frame before it is not counted");
  const camera = scene.camera;
  for (const frame of ["f2", "nobody", "", "__proto__", "constructor"]) {
    assertEquals(scene.presenter.showFrame(frame), false, frame);
  }
  assertEquals([scene.shown?.frame, scene.camera], ["f3", camera]);
  assert(scene.presenter.showFrame("f0"));
  assertEquals(scene.shown?.index, 0);
  scene.presenter.leave();
  assertEquals(scene.presenter.showFrame("f1"), false, "none once it is over");
});
