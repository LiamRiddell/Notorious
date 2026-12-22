import { assertEquals } from "@std/assert";
import { clampWidth, DOCK_WIDTH, readDockState } from "../overlay/dock.ts";

Deno.test("panel: the width stays inside its limits and a hostile stored state falls back", () => {
  assertEquals(clampWidth(10, 1_400), DOCK_WIDTH.min);
  assertEquals(clampWidth(5_000, 2_000), DOCK_WIDTH.max);
  assertEquals(clampWidth(Number.NaN, 1_400), DOCK_WIDTH.initial);
  assertEquals(clampWidth(600, 600), 360);
  assertEquals(readDockState(null), { open: false, width: DOCK_WIDTH.initial });
  assertEquals(readDockState("{"), { open: false, width: DOCK_WIDTH.initial });
  assertEquals(readDockState("[1]"), { open: false, width: DOCK_WIDTH.initial });
  assertEquals(readDockState('{"open":"yes","width":"wide"}'), {
    open: false,
    width: DOCK_WIDTH.initial,
  });
  assertEquals(readDockState('{"open":true,"width":99999}'), { open: true, width: DOCK_WIDTH.max });
  assertEquals(readDockState('{"open":true,"width":1}'), { open: true, width: DOCK_WIDTH.min });
});
