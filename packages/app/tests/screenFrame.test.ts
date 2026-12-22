/**
 * @module
 * The screen frame a board publishes for the window layers (screenFrame.ts): which frames can be
 * placed from, who owns the frame, and that a screen that mounts after another is never cleared
 * by the one it replaced. Hostile: a canvas with no size, numbers that are not finite, an id that
 * is empty, a prototype name or too long, a frame republished a thousand times.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { CanvasInsets } from "../src/canvasInsets.ts";
import {
  MAX_FRAME_BOARD_LENGTH,
  sameFrame,
  type ScreenFrame,
  usableFrame,
  useScreenFrameStore,
} from "../src/screenFrame.ts";

const INSETS = new CanvasInsets();

/**
 * A frame for a board with the numbers a canvas of 1000 by 600 has, changed by `change`.
 */
function frame(change: Partial<ScreenFrame> = {}): ScreenFrame {
  return {
    board: "01JB8Q00000000000000000BRD",
    canvas: { x: 8, y: 48, w: 1000, h: 600 },
    lane: { left: 56, right: 8, top: 8 },
    insets: INSETS,
    ...change,
  };
}

/**
 * The store with no frame and no owner, as a window starts.
 */
function reset(): void {
  useScreenFrameStore.setState({ frame: null, owner: null, wanted: false });
}

Deno.test("screen frame: a canvas with a size and a lane of numbers is a frame", () => {
  assert(usableFrame(frame()));
  assert(usableFrame(frame({ board: "x".repeat(MAX_FRAME_BOARD_LENGTH) })));
  assert(usableFrame(frame({ canvas: { x: -20, y: -4, w: 1, h: 1 } })));
});

Deno.test("screen frame: no frame, no size, no id or a number that is not finite is not one", () => {
  assertFalse(usableFrame(null));
  assertFalse(usableFrame(undefined));
  assertFalse(usableFrame(frame({ canvas: { x: 0, y: 0, w: 0, h: 600 } })));
  assertFalse(usableFrame(frame({ canvas: { x: 0, y: 0, w: 1000, h: 0 } })));
  assertFalse(usableFrame(frame({ canvas: { x: 0, y: 0, w: -1, h: 600 } })));
  assertFalse(usableFrame(frame({ canvas: { x: Number.NaN, y: 0, w: 10, h: 10 } })));
  assertFalse(usableFrame(frame({ canvas: { x: 0, y: 0, w: Infinity, h: 10 } })));
  assertFalse(usableFrame(frame({ lane: { left: Number.NaN, right: 0, top: 0 } })));
  assertFalse(usableFrame(frame({ lane: { left: 0, right: -Infinity, top: 0 } })));
  assertFalse(usableFrame(frame({ board: "" })));
  assertFalse(usableFrame(frame({ board: "x".repeat(MAX_FRAME_BOARD_LENGTH + 1) })));
});

Deno.test("screen frame: a prototype name is only an id, never a key anything is read through", () => {
  reset();
  for (const board of ["__proto__", "constructor", "toString"]) {
    useScreenFrameStore.getState().publish("owner", frame({ board }));
    assertEquals(useScreenFrameStore.getState().frame?.board, board);
  }
  assertEquals(Object.getPrototypeOf(useScreenFrameStore.getState().frame?.lane), Object.prototype);
});

Deno.test("screen frame: two frames are the same only when every number and the registry match", () => {
  assert(sameFrame(null, null));
  assertFalse(sameFrame(frame(), null));
  assertFalse(sameFrame(null, frame()));
  assert(sameFrame(frame(), frame()));
  assertFalse(sameFrame(frame(), frame({ canvas: { x: 8, y: 48, w: 999, h: 600 } })));
  assertFalse(sameFrame(frame(), frame({ lane: { left: 57, right: 8, top: 8 } })));
  assertFalse(sameFrame(frame(), frame({ board: "other" })));
  assertFalse(sameFrame(frame(), frame({ insets: new CanvasInsets() })));
});

Deno.test("screen frame: a published frame is read back, and a frame that cannot be placed from clears it", () => {
  reset();
  const { publish } = useScreenFrameStore.getState();
  publish("board-a", frame());
  assertEquals(useScreenFrameStore.getState().frame?.canvas.w, 1000);
  // A canvas that lost its size (hidden, collapsed) leaves no frame to place from.
  publish("board-a", frame({ canvas: { x: 0, y: 0, w: 0, h: 0 } }));
  assertEquals(useScreenFrameStore.getState().frame, null);
  publish("board-a", null);
  assertEquals(useScreenFrameStore.getState().frame, null);
});

Deno.test("screen frame: a screen that is not the owner cannot clear or spoil the owner's frame", () => {
  reset();
  const { publish, clear } = useScreenFrameStore.getState();
  publish("board-a", frame());
  // An unusable frame from another owner is ignored, not a way to take the frame away.
  publish("home", null);
  publish("home", frame({ board: "" }));
  assertEquals(useScreenFrameStore.getState().frame?.board, frame().board);
  clear("home");
  assertEquals(useScreenFrameStore.getState().owner, "board-a");
});

Deno.test("screen frame: the board that unmounts after the next one mounted leaves the newer frame", () => {
  reset();
  const { publish, clear } = useScreenFrameStore.getState();
  publish("old", frame({ board: "first" }));
  publish("new", frame({ board: "second" }));
  clear("old");
  assertEquals(useScreenFrameStore.getState().frame?.board, "second");
  clear("new");
  assertEquals(useScreenFrameStore.getState().frame, null);
  // Clearing again, or clearing a frame never published, changes nothing.
  clear("new");
  clear("never");
  assertEquals(useScreenFrameStore.getState().frame, null);
});

Deno.test("screen frame: the same frame published again is not a change anything is told of", () => {
  reset();
  let changes = 0;
  const stop = useScreenFrameStore.subscribe(() => changes++);
  const { publish } = useScreenFrameStore.getState();
  for (let at = 0; at < 1000; at++) publish("board", frame());
  stop();
  assertEquals(changes, 1);
});

Deno.test("screen frame: a frame is wanted only while a window layer says so, and saying it again changes nothing", () => {
  reset();
  assertEquals(useScreenFrameStore.getState().wanted, false);
  let changes = 0;
  const stop = useScreenFrameStore.subscribe(() => changes++);
  useScreenFrameStore.getState().want(true);
  useScreenFrameStore.getState().want(true);
  useScreenFrameStore.getState().want(false);
  useScreenFrameStore.getState().want(false);
  stop();
  assertEquals(changes, 2);
});

Deno.test("screen frame: the zoom card's reach is a number of pixels or absent, and a change of it is a change", () => {
  assert(usableFrame(frame({ footEnd: 246 })));
  assert(usableFrame(frame({ footEnd: 0 })));
  assertFalse(usableFrame(frame({ footEnd: -1 })));
  assertFalse(usableFrame(frame({ footEnd: Number.NaN })));
  assertFalse(usableFrame(frame({ footEnd: Number.POSITIVE_INFINITY })));
  assert(sameFrame(frame(), frame({ footEnd: 0 })));
  assertFalse(sameFrame(frame({ footEnd: 246 }), frame({ footEnd: 120 })));
  assertFalse(sameFrame(frame(), frame({ footEnd: 246 })));
});
