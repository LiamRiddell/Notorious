/**
 * @module
 * An edit's zoom to read is handed the canvas less the chrome along its edges (#1577): the tool
 * rail on the left and a panel on the right narrow the room, a part floating in a corner does
 * not, no insets leave the whole canvas, and no scene moves nothing.
 */
import { assertEquals } from "@std/assert";
import type { Rect } from "@notorious/canvas";
import { CanvasInsets, readClearOfChrome, type ReadingScene } from "../src/canvasInsets.ts";

/**
 * A scene of `width` by `height` that records every zoom to read it is asked for.
 */
function recordingScene(width: number, height: number) {
  const asked: { id: string; size: number; room: Rect | undefined }[] = [];
  const scene: ReadingScene = {
    viewport: { width, height },
    readable: (id, size, room) => void asked.push({ id, size, room }),
  };
  return { scene, asked };
}

Deno.test("read clear of chrome: the rail and a side panel narrow the room, a corner part does not", () => {
  const { scene, asked } = recordingScene(1280, 800);
  const insets = new CanvasInsets();
  insets.register("tool-rail", { rect: { x: 12, y: 100, w: 52, h: 400 }, edge: "left" });
  insets.register("comments", { rect: { x: 960, y: 0, w: 320, h: 800 }, edge: "right" });
  insets.register("zoom", { rect: { x: 1100, y: 740, w: 160, h: 40 }, edge: "none" });
  readClearOfChrome(scene, insets, "diagram-1", 14);
  assertEquals(asked, [{ id: "diagram-1", size: 14, room: { x: 64, y: 0, w: 896, h: 800 } }]);
});

Deno.test("read clear of chrome: no insets leave the whole canvas, and no scene moves nothing", () => {
  const { scene, asked } = recordingScene(640, 480);
  readClearOfChrome(scene, undefined, "a", 16);
  assertEquals(asked[0]?.room, { x: 0, y: 0, w: 640, h: 480 });
  readClearOfChrome(null, new CanvasInsets(), "a", 16);
  readClearOfChrome(undefined, undefined, "a", 16);
  assertEquals(asked.length, 1);
});

Deno.test("read clear of chrome: hostile: chrome wider than the window and a canvas that cannot be measured", () => {
  const { scene, asked } = recordingScene(200, 150);
  const insets = new CanvasInsets();
  insets.register("tool-rail", { rect: { x: 0, y: 0, w: 400, h: 150 }, edge: "left" });
  insets.register("broken", { rect: { x: NaN, y: 0, w: 10, h: 10 }, edge: "right" });
  readClearOfChrome(scene, insets, "__proto__", 16);
  assertEquals(asked[0]?.room?.w, 0, "no room, which the scene answers by moving nothing");
  const unmeasured = recordingScene(NaN, Infinity);
  readClearOfChrome(unmeasured.scene, undefined, "a", 16);
  assertEquals(unmeasured.asked[0]?.room, { x: 0, y: 0, w: 0, h: 0 });
});
