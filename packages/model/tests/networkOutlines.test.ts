/**
 * @module
 * Basic network outlines (#994, ADR-0241): each one's form and where its text sits, at ordinary
 * sizes, at sizes far from square and at sizes that are not sizes; and a name close to one read
 * as a rectangle.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import {
  type OutlinedBlock,
  outlineHits,
  outlineNameOf,
  SHAPE_TYPES,
  shapeOutline,
} from "../module.ts";

/**
 * A shape 200 by 100 at (1000, 500), with the outline given.
 */
function shape(outline: string): OutlinedBlock {
  return { kind: "shape", x: 1000, y: 500, w: 200, h: 100, style: { shape: outline } };
}

/**
 * The network outlines.
 */
const NETWORK = SHAPE_TYPES.filter((name) => name.startsWith("network_"));

Deno.test("network: a server's slots are in its top half, its name in the bottom", () => {
  const server = shapeOutline("network_server", 100, 200);
  assertEquals(server.details.length, 3);
  assert(server.details.every((line) => (line[0]?.y ?? 200) < 100), "slots in the top half");
  assertEquals([server.textBox.y, server.textBox.h], [100, 100]);
});

Deno.test("network: a database is the can; a router a flat cylinder crossed on top", () => {
  assertEquals(
    shapeOutline("network_database", 120, 200).path,
    shapeOutline("can", 120, 200).path,
  );
  const router = shapeOutline("network_router", 200, 100);
  assertEquals(router.details.length, 3, "the rim and two crossing lines");
  assert(!outlineHits(shape("network_router"), { x: 1001, y: 501 }, 1), "its round corner");
});

Deno.test("network: switch arrows, firewall bricks, a laptop, a phone and a user", () => {
  // A switch's arrows run both ways, each with a head.
  const arrows = shapeOutline("network_switch", 200, 100).details;
  assertEquals(arrows.map((line) => line.length), [5, 5]);
  assertEquals([arrows[0]?.[1]?.x, arrows[1]?.[1]?.x], [170, 30]);
  // A firewall is three courses of bricks.
  assertEquals(shapeOutline("network_firewall", 200, 90).details.length, 6);
  // A laptop's base is wider than its screen: the screen's top corners fall through.
  assert(!outlineHits(shape("network_laptop"), { x: 1002, y: 502 }, 1), "beside the screen");
  assert(outlineHits(shape("network_laptop"), { x: 1002, y: 598 }, 1), "the base");
  // A phone has round corners, a speaker and a button.
  assertEquals(shapeOutline("network_phone", 100, 200).details.length, 2);
  assert(!outlineHits({ ...shape("network_phone"), w: 100, h: 200 }, { x: 1001, y: 501 }, 1));
  // A user is a stroke, its name under it.
  const user = shapeOutline("network_user", 100, 200);
  assertEquals([user.closed, user.details.length], [false, 1]);
  assert(user.textBox.y >= 150);
});

Deno.test("network: every outline holds at sizes far from square and sizes that are not", () => {
  assertEquals(NETWORK.length, 8);
  for (const name of NETWORK) {
    for (const [w, h] of [[1, 1], [1_000_000, 1], [1, 1_000_000], [3, 400]] as const) {
      const outline = shapeOutline(name, w, h);
      for (const point of outline.polygon) {
        assert(Number.isFinite(point.x) && Number.isFinite(point.y), `${name} at ${w} by ${h}`);
        assert(point.y >= -1e-6 && point.y <= h + 1e-6, `${name} inside at ${w} by ${h}`);
      }
      assert(outline.textBox.w >= 0 && outline.textBox.h >= 0, `${name}'s text at ${w} by ${h}`);
    }
    for (const size of NUMERIC_EDGES) {
      const outline = shapeOutline(name, size, size);
      assert(outline.polygon.every((each) => Number.isFinite(each.y)), `${name} at ${size}`);
    }
  }
});

Deno.test("network: a near name, a prototype word or a newer name is read as a rectangle", () => {
  const strange = [
    "NETWORK_server",
    "network_servers",
    "network_",
    "network_cloud",
    ...PROTOTYPE_WORDS,
  ];
  for (const name of strange) {
    assertEquals(outlineNameOf(shape(name).style), "rectangle", name);
  }
  assertEquals(outlineNameOf(shape("network_switch").style), "network_switch");
});
