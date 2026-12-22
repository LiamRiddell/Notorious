import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import { loadOrder, MAX_ANCESTORS, type Placed } from "../src/loadOrder.ts";

const block = (id: string, x: number, y: number, parent: string | null = null): Placed => ({
  id,
  x,
  y,
  w: 100,
  h: 100,
  parent,
});

const VIEW = { x: 0, y: 0, w: 1_000, h: 1_000 };

Deno.test("load order: what meets the view comes first, the rest by distance from its middle", () => {
  const blocks = [
    block("far", 9_000, 9_000),
    block("near", 1_500, 500),
    block("in", 400, 400),
    block("farther", -20_000, 0),
    block("edge", 950, 950),
  ];
  const { first, rest } = loadOrder(blocks, VIEW);
  assertEquals(first.map((each) => each.id), ["in", "edge"]);
  assertEquals(rest.map((each) => each.id), ["near", "far", "farther"]);
});

Deno.test("load order: every block in the view is before every block outside it", () => {
  const blocks = Array.from(
    { length: 500 },
    (_, at) => block(`b${at}`, (at * 37) % 5_000, (at * 91) % 5_000),
  );
  const { first, rest } = loadOrder(blocks, VIEW);
  assertEquals(first.length + rest.length, blocks.length);
  for (const each of first) assert(each.x <= 1_000 && each.y <= 1_000);
  for (const each of rest) assert(each.x > 1_000 || each.y > 1_000);
  // Distances never shrink down the rest.
  const away = rest.map((each) => (each.x - 450) ** 2 + (each.y - 450) ** 2);
  for (let at = 1; at < away.length; at++) assert((away[at] ?? 0) >= (away[at - 1] ?? 0));
});

Deno.test("load order: the frames that hold a visible block come with it, nested ones too", () => {
  const blocks = [
    block("outer", 30_000, 30_000),
    block("inner", 20_000, 20_000, "outer"),
    block("card", 10, 10, "inner"),
    block("stranger", 40_000, 0),
  ];
  const { first, rest } = loadOrder(blocks, VIEW);
  assertEquals(first.map((each) => each.id), ["outer", "inner", "card"]);
  assertEquals(rest.map((each) => each.id), ["stranger"]);
});

Deno.test("load order: no view, or a view that is not a rectangle, loads the whole board at once", () => {
  const blocks = [block("a", 0, 0), block("b", 5_000, 5_000)];
  assertEquals(loadOrder(blocks, null), { first: blocks, rest: [] });
  for (const bad of NUMERIC_EDGES.filter((edge) => !Number.isFinite(edge) || edge < 0)) {
    assertEquals(loadOrder(blocks, { x: 0, y: 0, w: bad, h: 10 }).rest, []);
    if (!Number.isFinite(bad)) {
      assertEquals(loadOrder(blocks, { x: bad, y: 0, w: 10, h: 10 }).rest, []);
    }
  }
});

Deno.test("load order: an empty board and a view with no blocks in it", () => {
  assertEquals(loadOrder([], VIEW), { first: [], rest: [] });
  const { first, rest } = loadOrder([block("a", 9_000, 0)], VIEW);
  assertEquals([first.length, rest.length], [0, 1]);
});

Deno.test("load order: a parent cycle, a self parent and a missing parent do not loop or throw", () => {
  const blocks = [
    block("a", 10, 10, "b"),
    block("b", 9_000, 9_000, "a"),
    block("self", 20, 20, "self"),
    block("orphan", 30, 30, "gone"),
  ];
  const { first, rest } = loadOrder(blocks, VIEW);
  assertEquals(first.map((each) => each.id), ["a", "b", "self", "orphan"]);
  assertEquals(rest, []);
});

Deno.test("load order: a chain longer than the walk stops, and nothing is lost", () => {
  const depth = MAX_ANCESTORS * 2;
  const chain = Array.from(
    { length: depth },
    (_, at) => block(`c${at}`, at === 0 ? 10 : 50_000 + at, 50_000, `c${at + 1}`),
  );
  const { first, rest } = loadOrder(chain, VIEW);
  assertEquals(first.length + rest.length, depth);
  assert(first.length <= MAX_ANCESTORS + 2);
});

Deno.test("load order: blocks with positions that are not numbers load last and are not lost", () => {
  const odd = NUMERIC_EDGES.filter((edge) => !Number.isFinite(edge)).map((edge, at) =>
    block(`odd${at}`, edge, edge)
  );
  const blocks = [...odd, block("far", 9_000, 9_000), block("in", 10, 10)];
  const { first, rest } = loadOrder(blocks, VIEW);
  assertEquals(first.map((each) => each.id), ["in"]);
  assertEquals(rest[0]?.id, "far");
  assertEquals(rest.length, blocks.length - 1);
});

Deno.test("load order: ids named like prototype words are plain ids", () => {
  const blocks = PROTOTYPE_WORDS.map((word, at) => block(word, at * 10, 0, word));
  const { first, rest } = loadOrder(blocks, VIEW);
  assertEquals(first.length + rest.length, blocks.length);
});

Deno.test("load order: blocks tied in distance keep the board's order", () => {
  const blocks = [block("a", 5_000, 0), block("b", 5_000, 0), block("c", 5_000, 0)];
  assertEquals(loadOrder(blocks, VIEW).rest.map((each) => each.id), ["a", "b", "c"]);
});
