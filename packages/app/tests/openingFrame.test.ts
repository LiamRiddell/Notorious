/**
 * The opening view held while the canvas settles (openingFrame.ts): applied again at each new
 * size until the camera moves for another reason, never recursing, never kept after a refusal.
 */
import { assertEquals, assertThrows } from "@std/assert";
import type { Camera } from "@notorious/canvas";
import { OpeningFrame } from "../src/openingFrame.ts";

/**
 * A scene's camera and the events the frame wraps, with a count of the camera events passed on.
 */
function setup() {
  const scene: { camera: Camera } = { camera: { x: 0, y: 0, zoom: 1 } };
  const told: Camera[] = [];
  let viewports = 0;
  const events = {
    camera: (camera: Camera) => told.push(camera),
    viewport: () => viewports++,
  };
  const opening = new OpeningFrame(() => scene.camera);
  const wrapped = opening.following(events);
  return { scene, told, viewports: () => viewports, opening, wrapped };
}

Deno.test("opening frame: a new canvas size applies the frame again, whatever the person has not moved", () => {
  const { scene, opening, wrapped } = setup();
  let height = 800;
  opening.hold(() => {
    scene.camera = { x: 416, y: 500 - height / 2.5, zoom: 1.25 };
  });
  assertEquals(scene.camera.y, 180);
  // The canvas settles shorter; the scene's own report of the frame's move arrives a frame late.
  wrapped.camera(scene.camera);
  height = 700;
  wrapped.viewport?.();
  assertEquals(scene.camera.y, 220);
});

Deno.test("opening frame: the person's move lets the frame go, and a resize then leaves their view", () => {
  const { scene, opening, wrapped, told } = setup();
  opening.hold(() => {
    scene.camera = { x: 1, y: 2, zoom: 1 };
  });
  scene.camera = { x: 1, y: 52, zoom: 1 };
  wrapped.camera(scene.camera);
  scene.camera = { x: 9, y: 9, zoom: 1 };
  wrapped.viewport?.();
  assertEquals(scene.camera, { x: 9, y: 9, zoom: 1 });
  assertEquals(told.length, 1, "the camera event still reaches the owner");
});

Deno.test("opening frame: an arrival's own camera is applied once and never followed", () => {
  const { scene, opening, wrapped } = setup();
  let applied = 0;
  opening.hold(() => {
    applied++;
    scene.camera = { x: 5, y: 5, zoom: 2 };
  }, false);
  wrapped.viewport?.();
  wrapped.viewport?.();
  assertEquals(applied, 1);
});

Deno.test("opening frame: a frame that moves the camera in its own call does not recurse", () => {
  const { scene, opening, wrapped } = setup();
  let applied = 0;
  opening.hold(() => {
    applied++;
    scene.camera = { x: applied, y: 0, zoom: 1 };
    // The scene reports the move inside the call, and the canvas resizes inside it too.
    wrapped.camera(scene.camera);
    wrapped.viewport?.();
  });
  assertEquals(applied, 1);
});

Deno.test("opening frame: fault: a frame that throws is not held half applied and the next one runs", () => {
  const { opening, wrapped, scene } = setup();
  assertThrows(() =>
    opening.hold(() => {
      throw new Error("the board is gone");
    })
  );
  opening.hold(() => {
    scene.camera = { x: 3, y: 3, zoom: 1 };
  });
  scene.camera = { x: 4, y: 4, zoom: 1 };
  wrapped.viewport?.();
  assertEquals(scene.camera, { x: 3, y: 3, zoom: 1 });
});

Deno.test("opening frame: with no frame held, sizes and moves only pass through", () => {
  const { opening, wrapped, told, viewports } = setup();
  wrapped.camera({ x: 1, y: 1, zoom: 1 });
  wrapped.viewport?.();
  opening.release();
  assertEquals(told, [{ x: 1, y: 1, zoom: 1 }]);
  assertEquals(viewports(), 1);
});
