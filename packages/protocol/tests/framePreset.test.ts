import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { check } from "@notorious/validation";
import {
  FRAME_PRESET,
  FRAME_PRESETS,
  isFramePreset,
  parseClientMessage,
  readPreset,
} from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * Whether a raw command carrying `operation` is accepted.
 */
function accepted(operation: unknown): boolean {
  return parseClientMessage({
    type: "command",
    id: 1,
    board: BOARD,
    operations: [operation],
    note: null,
  }).ok;
}

Deno.test("frame preset: every listed name reads as itself, anything else as custom", () => {
  for (const preset of FRAME_PRESETS) {
    assert(isFramePreset(preset));
    assertEquals(readPreset(preset), preset);
    assert(check(FRAME_PRESET, preset).ok);
  }
  for (
    const value of ["A4", "a4 ", "а4", "16:9", "slides", "", ...PROTOTYPE_WORDS, ...VALUE_EDGES]
  ) {
    assertEquals(isFramePreset(value), false, typeof value);
    assertEquals(readPreset(value), "custom", typeof value);
  }
});

Deno.test("frame edit: any of the three fields, each checked; nothing else", () => {
  assert(accepted({ action: "format", id: "f", preset: "a4" }));
  assert(accepted({ action: "format", id: "f", contentHidden: true, clip: false }));
  assert(accepted({ action: "format", id: "f" }));
  assert(accepted({
    action: "add",
    block: { id: "f", kind: "frame", x: 0, y: 0, w: 794, h: 1123, preset: "a4", clip: true },
  }));
  for (
    const bad of [
      { action: "format", id: "f", preset: "A4" },
      { action: "format", id: "f", contentHidden: "true" },
      { action: "format", id: "f", clip: 1 },
      { action: "format", id: "f", fill: "red" },
      { action: "format", id: "__proto__/x", clip: true },
      ...PROTOTYPE_WORDS.map((preset) => ({ action: "format", id: "f", preset })),
    ]
  ) {
    assertEquals(accepted(bad), false, JSON.stringify(bad));
  }
});
