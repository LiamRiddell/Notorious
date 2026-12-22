/**
 * @module
 * Connectors cut at the edge of a frame that clips (#1102, ADR-0287): a line shows only inside the
 * rectangles of the clipping frames its ends sit in, its caps and labels show whole or not at all,
 * and a cut line answers hits only where it shows. Hostile numbers and shapes are refused, never
 * thrown.
 */
import { assert, assertEquals } from "@std/assert";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import { type ConnectorPath, pathBetween, type PathPoint } from "@notorious/model/blocks";
import { clipPath, clipPolyline, clipRectsOf, shownIn, wholeLine } from "../src/connectorClip.ts";
import { pathDistance } from "../src/connectorHits.ts";
import { ConnectorRoutes, type RoutedConnector } from "../src/connectorRoutes.ts";
import { placedLabels } from "../src/connectorLabels.ts";

const FRAME = { x: 0, y: 0, w: 200, h: 200 };

/**
 * A path from `from` to `to` with the default arrowhead at its end.
 */
function pathOf(
  from: PathPoint,
  to: PathPoint,
  via: readonly PathPoint[] = [],
  stroke: "solid" | "dashed" = "solid",
): ConnectorPath {
  const path = pathBetween(from, to, 2, { startCap: "none", endCap: "stealth", stroke }, via);
  return present(path);
}

Deno.test("connector clip: a line wholly inside, or inside one frame, is the path itself", () => {
  const path = pathOf({ x: 20, y: 20 }, { x: 180, y: 100 });
  assert(clipPath(path, [FRAME]) === path);
  assert(clipPath(path, [{ x: 500, y: 500, w: 10, h: 10 }, FRAME]) === path);
  assertEquals(path.clip, undefined);
});

Deno.test("connector clip: a line crossing the edge is cut there and loses the cap past it", () => {
  const path = pathOf({ x: 100, y: 100 }, { x: 400, y: 100 });
  assertEquals(path.caps.length, 1);
  const cut = present(clipPath(path, [FRAME]));
  assertEquals(cut.line.at(-1), { x: 200, y: 100 });
  assertEquals(cut.lineEnd, { x: 200, y: 100 });
  assertEquals(cut.end, { x: 200, y: 100 });
  assertEquals(cut.start, path.start);
  assertEquals(cut.caps.length, 0, "the arrowhead is past the edge, so it is left off");
  assertEquals(cut.bounds.x + cut.bounds.w <= 201, true, "the bounds hold only what shows");
  assertEquals(wholeLine(cut), path.line, "the labels and drags still read the whole line");
});

Deno.test("connector clip: the arrowhead stays when the tip is inside the frame", () => {
  const path = pathOf({ x: -300, y: 100 }, { x: 100, y: 100 });
  const cut = present(clipPath(path, [FRAME]));
  assertEquals(cut.caps.length, 1);
  assertEquals(cut.end, path.end);
  assertEquals(cut.line[0], { x: 0, y: 100 });
});

Deno.test("connector clip: a line none of which shows has no path", () => {
  const path = pathOf({ x: 300, y: 300 }, { x: 600, y: 300 });
  assertEquals(clipPath(path, [FRAME]), null);
  assertEquals(clipPath(path, []), null);
});

Deno.test("connector clip: a zero-size, negative or unreal frame shows nothing of its line", () => {
  const path = pathOf({ x: 20, y: 20 }, { x: 180, y: 100 });
  assertEquals(clipRectsOf(["a"], () => ({ x: 0, y: 0, w: 0, h: 50 })), []);
  assertEquals(clipRectsOf(["a"], () => ({ x: 0, y: 0, w: -5, h: 50 })), []);
  assertEquals(clipRectsOf(["a"], () => ({ x: Number.NaN, y: 0, w: 5, h: 50 })), []);
  assertEquals(clipRectsOf(["a"], () => ({ x: 0, y: 0, w: Infinity, h: 50 })), []);
  assertEquals(clipPath(path, clipRectsOf(["a"], () => ({ x: 0, y: 0, w: 0, h: 0 })) ?? []), null);
});

Deno.test("connector clip: an end in no clipping frame, or free, adds no rectangle", () => {
  assertEquals(clipRectsOf(["a", "b"], () => null), null);
  assertEquals(clipRectsOf([{ x: 1, y: 2 }, "b"], () => null), null);
  assertEquals(clipRectsOf([{ x: 1, y: 2 }, "b"], () => FRAME), [FRAME]);
  // The same frame at both ends counts once; a block named like a prototype word is only a name.
  assertEquals(clipRectsOf(["a", "b"], () => FRAME), [FRAME]);
  assertEquals(clipRectsOf([...PROTOTYPE_WORDS], () => null), null);
});

Deno.test("connector clip: a line between two frames shows a stretch in each and not between", () => {
  const left = { x: 0, y: 0, w: 100, h: 100 };
  const right = { x: 400, y: 0, w: 100, h: 100 };
  const path = pathOf({ x: 50, y: 50 }, { x: 450, y: 50 });
  const cut = present(clipPath(path, [left, right]));
  const pieces = clipPolyline(path.line, [left, right]);
  assertEquals(pieces.length, 2);
  // The longest stretch answers hits; both are drawn as runs.
  assertEquals(present(cut.runs).length, 8);
  assertEquals(shownIn({ x: 250, y: 50 }, cut.clip?.rects ?? []), false);
  // A press between the frames misses the cut line; one inside a frame hits it.
  assertEquals(pathDistance(cut, { x: 250, y: 50 }) > 100, true);
  assertEquals(
    pathDistance(cut, { x: 60, y: 50 }) < 1 || pathDistance(cut, { x: 440, y: 50 }) < 1,
    true,
  );
});

Deno.test("connector clip: a line whose ends are in nested frames shows in the outer rectangle", () => {
  const outer = { x: 0, y: 0, w: 300, h: 300 };
  const inner = { x: 50, y: 50, w: 100, h: 100 };
  const path = pathOf({ x: 60, y: 60 }, { x: 280, y: 280 });
  const cut = present(clipPath(path, [inner, outer]));
  assertEquals(cut.line.at(-1), path.lineEnd);
  assertEquals(cut.line[0], path.lineStart);
  assertEquals(cut.end, path.end);
});

Deno.test("connector clip: an elbowed line that leaves and comes back is drawn in pieces", () => {
  // Out of the frame at the top and back in: three corners, two stretches inside.
  const frame = { x: 0, y: 0, w: 100, h: 100 };
  const path = pathOf({ x: 20, y: 80 }, { x: 80, y: 80 }, [{ x: 20, y: -50 }, { x: 80, y: -50 }]);
  const cut = present(clipPath(path, [frame]));
  assertEquals(present(cut.runs).length > 0, true);
  const stretches = clipPolyline(path.line, [frame]);
  assertEquals(stretches.length, 2);
  for (const piece of stretches) for (const point of piece) assert(shownIn(point, [frame]));
});

Deno.test("connector clip: a dashed line keeps only the dashes that show", () => {
  const path = pathOf({ x: 100, y: 100 }, { x: 700, y: 100 }, [], "dashed");
  const runs = present(path.runs);
  const cut = present(clipPath(path, [FRAME]));
  const kept = present(cut.runs);
  assert(kept.length > 0 && kept.length < runs.length);
  for (let at = 0; at < kept.length; at += 2) {
    assert(shownIn({ x: kept[at] ?? 0, y: kept[at + 1] ?? 0 }, [FRAME]));
  }
});

Deno.test("connector clip: a cut path cut again by a smaller frame keeps the whole line", () => {
  const path = pathOf({ x: 100, y: 100 }, { x: 600, y: 100 });
  const once = present(clipPath(path, [FRAME]));
  const twice = present(clipPath(once, [{ x: 0, y: 0, w: 150, h: 200 }]));
  assertEquals(twice.clip?.whole, path.line);
  assertEquals(twice.line.at(-1), { x: 150, y: 100 });
});

Deno.test("connector clip: hostile points never throw", () => {
  const path = pathOf({ x: 20, y: 20 }, { x: 180, y: 100 });
  const broken = { ...path, bounds: { x: Number.NaN, y: 0, w: 1, h: 1 } };
  assert(clipPath(broken, [FRAME]) === broken);
  assertEquals(clipPolyline([{ x: Number.NaN, y: 0 }, { x: 5, y: 5 }], [FRAME]), []);
  assertEquals(clipPolyline([], [FRAME]), []);
  assertEquals(clipPolyline([{ x: 5, y: 5 }], [FRAME]), []);
  assertEquals(clipPolyline([{ x: 1, y: 1 }, { x: 1e300, y: 1e300 }], [FRAME]).length, 1);
});

Deno.test("connector clip: a label whose place is cut away is not drawn", () => {
  const path = pathOf({ x: 100, y: 100 }, { x: 500, y: 100 });
  const cut = present(clipPath(path, [FRAME]));
  const labels = [
    { id: "near", text: "a", position: 0.1 },
    { id: "far", text: "b", position: 0.9 },
  ];
  assertEquals(placedLabels("c", path, labels).length, 2);
  const shown = placedLabels("c", cut, labels);
  assertEquals(shown.map((label) => label.label), ["near"]);
  // The place of the shown label is where the whole line puts it, not slid along the cut one.
  assertEquals(shown[0]?.x, placedLabels("c", path, labels)[0]?.x);
});

Deno.test("connector clip: routes cut a path as it is routed and keep the whole for pictures", () => {
  const blocks = new Map([
    ["a", { kind: "note", x: 0, y: 0, w: 100, h: 100 }],
    ["b", { kind: "note", x: 400, y: 0, w: 100, h: 100 }],
  ]);
  const endsOf = (connector: RoutedConnector) => {
    const from = blocks.get(String(connector.from));
    const to = blocks.get(String(connector.to));
    return from === undefined || to === undefined
      ? undefined
      : [{ block: from, anchor: "auto" as const }, { block: to, anchor: "auto" as const }] as const;
  };
  const routes = new ConnectorRoutes<RoutedConnector>();
  routes.load([{ id: "ab", from: "a", to: "b" }]);
  routes.clipWith((_connector, path) => clipPath(path, [{ x: 0, y: 0, w: 200, h: 200 }]));
  routes.routeAll(endsOf, 2);
  const cut = present(routes.paths.get("ab"));
  assertEquals(cut.clip !== undefined, true);
  assertEquals(present(routes.wholePath("ab")).clip, undefined);
  assertEquals(present(routes.wholePath("ab")).end, { x: 400, y: 50 });
  // Taking the clip away routes the line whole again.
  routes.clipWith(null);
  routes.route(["ab"], endsOf, 2);
  assertEquals(present(routes.paths.get("ab")).clip, undefined);
  // A clip that shows none of it leaves the connector without a path, but its whole is kept.
  routes.clipWith(() => null);
  routes.route(["ab"], endsOf, 2);
  assertEquals(routes.paths.has("ab"), false);
  assertEquals(routes.wholePath("ab")?.end, { x: 400, y: 50 });
  routes.remove("ab");
  assertEquals(routes.wholePath("ab"), undefined);
});
