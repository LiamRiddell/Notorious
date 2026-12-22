/**
 * @module
 * Clip content in the frame's toolbar (#134): on when every selected frame clips, off when none
 * does, mixed in between; it clips every selected frame in one call, or stops them all once every
 * one clips. The card layer's cut at a clipping frame's edge is the app's (`cardClip.test.ts`).
 */
import { assert, assertEquals } from "@std/assert";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { NO_STYLE } from "@notorious/model/blocks";
import { CLIP_SECTION, clippedState } from "../src/frameToolbar.ts";

/**
 * A frame, clipping or not.
 */
function frame(id: string, clip?: boolean): SceneBlock {
  return {
    id,
    kind: "frame",
    x: 0,
    y: 0,
    w: 400,
    h: 300,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...(clip === undefined ? {} : { clip }),
  };
}

Deno.test("frame clip toolbar: on, off or mixed over the selected frames", () => {
  assertEquals(clippedState({ blocks: [] }), undefined);
  assertEquals(clippedState({ blocks: [frame("a"), frame("b", false)] }), false);
  assertEquals(clippedState({ blocks: [frame("a", true), frame("b", true)] }), true);
  assertEquals(clippedState({ blocks: [frame("a", true), frame("b")] }), "mixed");
});

Deno.test("frame clip toolbar: one call clips every selected frame, or stops them all", () => {
  const control = CLIP_SECTION.controls[0];
  assert(control !== undefined && "command" in control.action);
  const action = control.action;
  const selection = { blocks: [frame("a"), frame("b", true)] };
  assertEquals(action.command, "board.frame.clip");
  assertEquals(action.inputs(selection), [{ ids: ["a", "b"], clip: true }]);
  assert(action.whenOn !== undefined);
  assertEquals(action.whenOn.inputs(selection), [{ ids: ["a", "b"], clip: false }]);
  assertEquals(action.inputs({ blocks: [] }), []);
});
