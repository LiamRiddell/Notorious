/**
 * @module
 * `ViewGate` (../src/viewGate.ts, #3372): the camera a scene reports before its board arrives is
 * dropped, the camera the board opened at is sent once on arrival, and what the scene reports after
 * goes through. Hostile: a flood of early reports, an opening twice, camera numbers that are not
 * finite (passed on untouched: reading them is the store's job).
 */
import { assert, assertEquals } from "@std/assert";
import type { Camera } from "@notorious/canvas";
import { ViewGate } from "../src/viewGate.ts";

/**
 * A recorder of the cameras a gate lets through.
 */
function recorder(): { readonly seen: Camera[]; readonly gate: ViewGate } {
  const seen: Camera[] = [];
  return { seen, gate: new ViewGate((camera) => void seen.push(camera)) };
}

Deno.test("view gate: the default camera reported before arrival is dropped", () => {
  const { seen, gate } = recorder();
  gate.report({ x: 0, y: 0, zoom: 1 });
  assertEquals(seen, []);
  assert(!gate.isOpen);
});

Deno.test("view gate: arrival sends the opening camera once and later reports pass", () => {
  const { seen, gate } = recorder();
  gate.report({ x: 0, y: 0, zoom: 1 });
  gate.open({ x: -40, y: 12, zoom: 0.33 });
  gate.report({ x: -41, y: 12, zoom: 0.33 });
  assertEquals(seen, [{ x: -40, y: 12, zoom: 0.33 }, { x: -41, y: 12, zoom: 0.33 }]);
  assert(gate.isOpen);
});

Deno.test("view gate: opening twice sends nothing the second time, and a flood before arrival sends nothing", () => {
  const { seen, gate } = recorder();
  for (let step = 0; step < 10_000; step++) gate.report({ x: step, y: 0, zoom: 1 });
  assertEquals(seen.length, 0);
  gate.open({ x: 1, y: 2, zoom: 3 });
  gate.open({ x: 9, y: 9, zoom: 9 });
  assertEquals(seen, [{ x: 1, y: 2, zoom: 3 }]);
});

Deno.test("view gate: cameras that are not finite pass through untouched once open, never as a crash", () => {
  const { seen, gate } = recorder();
  gate.report({ x: Number.NaN, y: 0, zoom: 1 });
  assertEquals(seen.length, 0);
  gate.open({ x: 0, y: 0, zoom: 1 });
  gate.report({ x: Number.NaN, y: Infinity, zoom: -0 });
  assertEquals(seen.length, 2);
});
