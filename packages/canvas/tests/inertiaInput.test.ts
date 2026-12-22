/**
 * @module
 * Tests for the listened input with pan inertia's interrupts (#1728): a press, a wheel step, a
 * trackpad zoom and the first call of a pinch stop a throw before the gesture engine hears them;
 * a button up or a pinch's end that ends a drag pan asks for the throw, and one that ends anything
 * else does not; every other call goes through unchanged.
 */
import { assertEquals } from "@std/assert";
import { inertiaInput } from "../src/inertiaInput.ts";
import type { ListenedInput } from "../src/sceneListeners.ts";

/**
 * A stand-in engine that records every call and says whether a pan is under way.
 */
function recordingInput(): { input: ListenedInput; calls: string[]; state: { panning: boolean } } {
  // Each member pushes its name; up and endPinch also end the pan, as the engine's would.
  const calls: string[] = [];
  const state = { panning: false };
  const record = (name: string) => () => void calls.push(name);
  const input: ListenedInput = {
    busy: false,
    inking: false,
    blurred: record("blurred"),
    cancel: () => {
      calls.push("cancel");
      return true;
    },
    contextMenu: record("contextMenu"),
    doubleClick: record("doubleClick"),
    down: record("down"),
    endPinch: () => {
      calls.push("endPinch");
      state.panning = false;
    },
    leave: record("leave"),
    inkSamples: record("inkSamples"),
    move: record("move"),
    pinch: record("pinch"),
    releaseKey: record("releaseKey"),
    setEraserEnd: record("setEraserEnd"),
    setModifiers: record("setModifiers"),
    setPressure: record("setPressure"),
    setSpace: record("setSpace"),
    up: () => {
      calls.push("up");
      state.panning = false;
    },
    wheel: record("wheel"),
    zoomBy: record("zoomBy"),
  };
  return { input, calls, state };
}

const POINT = { x: 1, y: 2 };
const NO_KEYS = { shift: false, command: false, alt: false };
const WHEEL = {
  deltaX: 0,
  deltaY: 10,
  deltaMode: 0,
  ctrlKey: false,
  shiftKey: false,
  metaKey: false,
  time: 0,
};

Deno.test("inertia input: a press, a wheel and a zoom stop the throw before the engine hears", () => {
  const { input, calls, state } = recordingInput();
  const wrapped = inertiaInput(input, () => state.panning, {
    stop: () => calls.push("stop"),
    released: () => calls.push("released"),
  });
  wrapped.down(POINT, 0, NO_KEYS, "mouse");
  wrapped.wheel(POINT, WHEEL);
  wrapped.zoomBy(POINT, 1.1);
  assertEquals(calls, ["stop", "down", "stop", "wheel", "stop", "zoomBy"]);
});

Deno.test("inertia input: letting go of a drag pan asks for the throw; other ends do not", () => {
  const { input, calls, state } = recordingInput();
  const wrapped = inertiaInput(input, () => state.panning, {
    stop: () => calls.push("stop"),
    released: () => calls.push("released"),
  });
  state.panning = true;
  wrapped.up(POINT, NO_KEYS, 1);
  assertEquals(calls, ["up", "released"]);
  calls.length = 0;
  wrapped.up(POINT, NO_KEYS, 0);
  assertEquals(calls, ["up"], "an up that ended no pan throws nothing");
  state.panning = true;
  calls.length = 0;
  wrapped.endPinch();
  assertEquals(calls, ["endPinch", "released"]);
});

Deno.test("inertia input: a pinch's first call stops a throw, its moves do not", () => {
  const { input, calls, state } = recordingInput();
  const wrapped = inertiaInput(input, () => state.panning, {
    stop: () => calls.push("stop"),
    released: () => calls.push("released"),
  });
  wrapped.pinch(POINT, { x: 50, y: 50 });
  state.panning = true;
  wrapped.pinch(POINT, { x: 60, y: 60 });
  assertEquals(calls, ["stop", "pinch", "pinch"]);
});

Deno.test("inertia input: every other call goes through unchanged", () => {
  const { input, calls, state } = recordingInput();
  const wrapped = inertiaInput(input, () => state.panning, {
    stop: () => calls.push("stop"),
    released: () => calls.push("released"),
  });
  wrapped.move(POINT, NO_KEYS);
  wrapped.blurred();
  assertEquals(wrapped.cancel(), true);
  wrapped.setSpace(true);
  wrapped.releaseKey("a");
  wrapped.leave();
  assertEquals([wrapped.busy, wrapped.inking], [false, false]);
  assertEquals(calls, ["move", "blurred", "cancel", "setSpace", "releaseKey", "leave"]);
});
