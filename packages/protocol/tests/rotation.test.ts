/**
 * @module
 * A block's rotation as it travels (ADR-0104): the angle an edit may send, the `rotate` edit and
 * `rotation` on `add`, the angle a read answers, and how a stored angle turns into (-180, 180].
 */
import { assert, assertEquals } from "@std/assert";
import { VALUE_EDGES } from "#test-kit";
import { check } from "@notorious/validation";
import {
  MAX_ROTATION_INPUT,
  normalizeRotation,
  parseClientMessage,
  readRotation,
  ROTATION,
  ROTATION_VIEW,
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

Deno.test("rotation: an edit sends any finite angle within a million degrees", () => {
  for (const angle of [0, -0, 45.5, 180, -180, 540, -MAX_ROTATION_INPUT, MAX_ROTATION_INPUT]) {
    assert(check(ROTATION, angle).ok, String(angle));
    assert(accepted({ action: "rotate", id: "s1", rotation: angle }), String(angle));
  }
  const zero = check(ROTATION, -0);
  assert(zero.ok && Object.is(zero.value, 0), "-0 reads as 0");
  for (
    const angle of [NaN, Infinity, -Infinity, MAX_ROTATION_INPUT + 1, "30", null, ...VALUE_EDGES]
  ) {
    if (typeof angle === "number" && Math.abs(angle) <= MAX_ROTATION_INPUT) continue;
    assert(!check(ROTATION, angle).ok, typeof angle);
    assert(!accepted({ action: "rotate", id: "s1", rotation: angle }), typeof angle);
  }
});

Deno.test("rotation: a rotate edit names one block; add takes a rotation; nothing else rides along", () => {
  assert(!accepted({ action: "rotate", id: "s1" }), "an angle is needed");
  assert(!accepted({ action: "rotate", rotation: 30 }), "a block is needed");
  assert(!accepted({ action: "rotate", id: "s 1", rotation: 30 }), "an id that is no id");
  assert(!accepted({ action: "rotate", id: "s1", rotation: 30, x: 4 }), "an unknown field");
  const block = { id: "s1", kind: "shape", x: 0, y: 0, w: 100, h: 100 };
  assert(accepted({ action: "add", block: { ...block, rotation: -90 } }));
  assert(!accepted({ action: "add", block: { ...block, rotation: NaN } }));
});

Deno.test("rotation: a read answers from -180 to 180; a stored angle turns into (-180, 180]", () => {
  assert(check(ROTATION_VIEW, 180).ok);
  assert(!check(ROTATION_VIEW, 181).ok);
  for (
    const [stored, read] of [[540, 180], [-180, 180], [360, 0], [-0, 0], [190, -170], [
      1e300,
      normalizeRotation(1e300),
    ]]
  ) {
    assertEquals(readRotation(stored), read, String(stored));
  }
  for (const value of [NaN, Infinity, "45", null, undefined, {}, []]) {
    assertEquals(readRotation(value), 0, typeof value);
  }
  for (let degrees = -1000; degrees <= 1000; degrees += 7.5) {
    const turned = normalizeRotation(degrees);
    assert(turned > -180 && turned <= 180, String(degrees));
    assert(
      Math.abs(((turned - degrees) % 360 + 360) % 360) < 1e-9 ||
        Math.abs(((turned - degrees) % 360 + 360) % 360 - 360) < 1e-9,
    );
  }
});
