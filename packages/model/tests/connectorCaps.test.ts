/**
 * @module
 * every reference whiteboard cap's geometry (#90, ADR-0100): drawn behind its tip and within its
 * length at widths 1 and 24, wider than the line, the line stopping inside it, shrunk whole into a
 * short line's room, turned with the line, and a name no build lists drawn as the default
 * arrowhead.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { CONNECTOR_CAPS, type ConnectorCap } from "@notorious/protocol";
import { arrowLength, capPoints, placeCap } from "../src/blocks/connectorCaps.ts";
import { pathBetween } from "../src/blocks/connectorPath.ts";

/**
 * Every cap but none.
 */
const DRAWN = CONNECTOR_CAPS.filter((cap) => cap !== "none");

Deno.test("connector caps: each is drawn behind its tip, wider than the line, at 1 and 24", () => {
  for (const width of [1, 24]) {
    for (const cap of DRAWN) {
      const placed = placeCap(cap, { x: 100, y: 0 }, 1, 0, width, 10_000);
      const drawing = placed.drawing;
      assert(drawing !== null, `${cap} at ${width} is drawn`);
      const points = capPoints(drawing);
      assert(points.length >= 2, cap);
      assert(points.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)), cap);
      // Behind the tip, within two heads of it.
      const reach = arrowLength(width) * 2;
      assert(points.every((point) => point.x <= 100 + 1e-9 && point.x >= 100 - reach), cap);
      const spread = Math.max(...points.map((point) => point.y)) -
        Math.min(...points.map((point) => point.y));
      assert(spread > width, `${cap} at ${width}: ${spread} across`);
      assert(placed.inset >= 0 && placed.inset <= reach, `${cap}'s line stops inside it`);
    }
  }
});

Deno.test("connector caps: solid, open and marked caps draw in their own parts", () => {
  const parts = (cap: ConnectorCap) => {
    const drawing = placeCap(cap, { x: 0, y: 0 }, 1, 0, 2, 100).drawing;
    return [drawing?.solid.length ?? 0, drawing?.hollow.length ?? 0, drawing?.strokes.length ?? 0];
  };
  for (
    const cap of [
      "stealth",
      "rounded_stealth",
      "filled_triangle",
      "filled_diamond",
      "filled_oval",
    ] as const
  ) {
    assertEquals(parts(cap), [1, 0, 0], cap);
  }
  for (const cap of ["triangle", "diamond", "oval"] as const) {
    assertEquals(parts(cap), [0, 1, 0], cap);
  }
  assertEquals(parts("arrow"), [0, 0, 1]);
  assertEquals(parts("erd_one"), [0, 0, 1]);
  assertEquals(parts("erd_only_one"), [0, 0, 2]);
  assertEquals(parts("erd_many"), [0, 0, 2]);
  assertEquals(parts("erd_one_or_many"), [0, 0, 3]);
  assertEquals(parts("erd_zero_or_one"), [0, 1, 1], "a bar and an open circle");
  assertEquals(parts("erd_zero_or_many"), [0, 1, 2], "a crow's foot and an open circle");
  // An open cap stops the line at its back, so the board's color inside it shows.
  assertEquals(placeCap("triangle", { x: 0, y: 0 }, 1, 0, 2, 100).inset, arrowLength(2));
  // The marks let the line run to the tip.
  assertEquals(placeCap("erd_many", { x: 0, y: 0 }, 1, 0, 2, 100).inset, 0);
});

Deno.test("connector caps: a short line's caps shrink whole into half of it", () => {
  for (const cap of DRAWN) {
    const path = pathBetween({ x: 0, y: 0 }, { x: 20, y: 0 }, 24, { startCap: cap, endCap: cap });
    assert(path !== null, cap);
    const points = path.caps.flatMap(capPoints);
    assert(points.every((point) => point.x >= -1e-9 && point.x <= 20 + 1e-9), `${cap} stays on it`);
    assert(path.lineStart.x <= path.lineEnd.x + 1e-9, `${cap}: the caps never cross`);
  }
  // No room draws nothing longer than none.
  const none = placeCap("stealth", { x: 0, y: 0 }, 1, 0, 2, 0);
  assert(
    capPoints(none.drawing ?? { solid: [], hollow: [], strokes: [] }).every((point) =>
      point.x === 0
    ),
  );
});

Deno.test("connector caps: a cap turns with its line, the start's facing the other way", () => {
  const down = placeCap("filled_triangle", { x: 0, y: 100 }, 0, 1, 2, 100).drawing;
  assert(down !== null);
  assert(capPoints(down).every((point) => point.y <= 100 + 1e-9), "behind a tip below");
  const path = pathBetween({ x: 0, y: 0 }, { x: 300, y: 0 }, 2, {
    startCap: "filled_triangle",
    endCap: "none",
  });
  assert(path !== null);
  assert(
    capPoints(path.caps[0] ?? { solid: [], hollow: [], strokes: [] }).every((point) =>
      point.x >= 0
    ),
    "the start's cap points back at the start",
  );
});

Deno.test("hostile: a name no build lists draws the default arrowhead, never a prototype", () => {
  const stealth = placeCap("stealth", { x: 0, y: 0 }, 1, 0, 2, 100);
  for (const word of [...PROTOTYPE_WORDS, "spiral", ""]) {
    const cap: ConnectorCap = JSON.parse(JSON.stringify(word));
    assertEquals(placeCap(cap, { x: 0, y: 0 }, 1, 0, 2, 100), stealth, word);
  }
});
