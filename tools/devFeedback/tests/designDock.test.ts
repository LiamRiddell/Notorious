import { assert, assertEquals } from "@std/assert";
import { type DockInput, dockLayout, NARROW_WINDOW } from "../overlay/designDock.ts";
import { DOCK_WIDTH } from "../overlay/dock.ts";

const base: DockInput = {
  viewport: { width: 800, height: 700 },
  open: true,
  width: 360,
  designing: true,
  center: 100,
  side: "end",
};

Deno.test("dockLayout: a narrow window under design floats the narrowest panel and keeps the page whole", () => {
  const layout = dockLayout(base);
  assertEquals(layout.overlay, true);
  assertEquals(layout.width, DOCK_WIDTH.min);
  assertEquals(layout.side, "end");
  assertEquals(layout.area, { left: 0, width: 800 - DOCK_WIDTH.min, height: 700 });
});

Deno.test("dockLayout: an element under the panel moves the panel to the other side, and it stays there", () => {
  const under = dockLayout({ ...base, center: 700 });
  assertEquals(under.side, "start");
  assertEquals(under.area, { left: DOCK_WIDTH.min, width: 800, height: 700 });
  // The element is now clear, so the panel stays on the start side while it does not cover it.
  assertEquals(dockLayout({ ...base, center: 700, side: "start" }).side, "start");
  assertEquals(dockLayout({ ...base, center: 500, side: "start" }).side, "start");
  // Under the start side panel it goes back to the end.
  assertEquals(dockLayout({ ...base, center: 100, side: "start" }).side, "end");
});

Deno.test("dockLayout: a wide window, a closed panel or no design keep the normal layout", () => {
  const wide = dockLayout({ ...base, viewport: { width: NARROW_WINDOW, height: 700 } });
  assertEquals([wide.overlay, wide.width, wide.area.width], [false, 360, NARROW_WINDOW - 360]);
  const closed = dockLayout({ ...base, open: false });
  assertEquals([closed.overlay, closed.area.width], [false, 800]);
  const plain = dockLayout({ ...base, designing: false });
  assertEquals([plain.overlay, plain.width, plain.area.width], [false, 360, 440]);
});

Deno.test("dockLayout: hostile numbers never give a negative or non-finite area", () => {
  for (const width of [Number.NaN, -50, 0, Number.POSITIVE_INFINITY]) {
    for (const center of [Number.NaN, -9e9, 9e9, null]) {
      const layout = dockLayout({ ...base, viewport: { width, height: width }, center });
      assert(Number.isFinite(layout.area.left) && Number.isFinite(layout.area.width));
      assert(layout.width > 0);
    }
  }
});
