/**
 * @module
 * Choosing the sides connector ends use (#548): the side facing the other block, the opposite
 * side at the other end, ends spread along a shared side in the order that stops their lines
 * crossing there, and the edges of the input (nothing, one block, a block joined to itself, a
 * connector twice, a cycle, pieces apart) and hostile ones (ids named like inherited properties,
 * places that are no number, enormous places, 5,000 blocks inside a time budget, input over the
 * budget). The same input answers the same way, and it moves and mutates nothing.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import {
  angleAlongSide,
  chooseConnectorSides,
  type ConnectorSides,
  facingSide,
  type LayoutNode,
  MAX_SIDE_BLOCKS,
  MAX_SIDE_CONNECTORS,
  MAX_SIDE_COORDINATE,
  oppositeSide,
  type PendingEnd,
  slotAnchor,
  slotOrder,
} from "../blocks.ts";

/**
 * A block 100 wide and 50 high at x, y.
 */
function node(id: string, x = 0, y = 0, w = 100, h = 50): LayoutNode {
  return { id, x, y, w, h };
}

/**
 * An edge from one block to another.
 */
function edge(from: string, to: string) {
  return { from, to };
}

/**
 * The choice for the connector from one block to another.
 */
function choiceOf(choices: readonly ConnectorSides[], from: string, to: string): ConnectorSides {
  return present(choices.find((one) => one.from === from && one.to === to), `${from} to ${to}`);
}

Deno.test("facingSide: the side toward the block further off on the longer axis", () => {
  const origin = node("a");
  assertEquals(facingSide(origin, node("b", 300, 0)), "right");
  assertEquals(facingSide(origin, node("b", -300, 0)), "left");
  assertEquals(facingSide(origin, node("b", 0, 300)), "bottom");
  assertEquals(facingSide(origin, node("b", 0, -300)), "top");
});

Deno.test("facingSide: sizes count, so a tall block beside a wide one faces by shape", () => {
  const wide = node("a", 0, 0, 400, 20);
  // Centers 250 across and 10 down: level for a wide block, so across wins.
  assertEquals(facingSide(wide, node("b", 400, 0, 100, 20)), "right");
  assertEquals(facingSide(wide, node("b", 100, 200, 100, 20)), "bottom");
});

Deno.test("facingSide: level middles use right, a diagonal tie goes across, zero sizes hold", () => {
  assertEquals(facingSide(node("a"), node("b")), "right");
  assertEquals(facingSide(node("a", 0, 0, 100, 100), node("b", 100, 100, 100, 100)), "right");
  assertEquals(facingSide(node("a", 0, 0, 0, 0), node("b", 0, 0, 0, 0)), "right");
  assertEquals(facingSide(node("a", 0, 0, 0, 0), node("b", 0, 5, 0, 0)), "right");
});

Deno.test("oppositeSide: pairs each side with the other end of its axis", () => {
  assertEquals(oppositeSide("top"), "bottom");
  assertEquals(oppositeSide("bottom"), "top");
  assertEquals(oppositeSide("left"), "right");
  assertEquals(oppositeSide("right"), "left");
});

Deno.test("slotAnchor: one end is the side's name, several are even points along it", () => {
  assertEquals(slotAnchor("top", 0, 1), "top");
  assertEquals(slotAnchor("left", 0, 0), "left");
  assertEquals(slotAnchor("top", 0, 3), { x: 0.25, y: 0 });
  assertEquals(slotAnchor("bottom", 2, 3), { x: 0.75, y: 1 });
  assertEquals(slotAnchor("left", 1, 3), { x: 0, y: 0.5 });
  assertEquals(slotAnchor("right", 0, 1), "right");
  assertEquals(slotAnchor("right", 1, 2), { x: 1, y: 2 / 3 });
});

Deno.test("slotAnchor: every slot lies inside the side's 0 to 1 range", () => {
  for (const count of [2, 3, 10, 1000]) {
    for (let at = 0; at < count; at++) {
      const anchor = slotAnchor("top", at, count);
      assert(typeof anchor === "object" && anchor.x > 0 && anchor.x < 1);
    }
  }
});

Deno.test("angleAlongSide: grows left to right on top and top to bottom on a left side", () => {
  const block = node("a", 0, 0);
  const near = angleAlongSide(block, node("l", -300, -300), "top");
  const straight = angleAlongSide(block, node("m", 0, -300), "top");
  const far = angleAlongSide(block, node("r", 300, -300), "top");
  assert(near < straight && straight < far);
  const above = angleAlongSide(block, node("u", -300, -100), "left");
  const below = angleAlongSide(block, node("d", -300, 100), "left");
  assert(above < below);
  assertEquals(angleAlongSide(block, node("same"), "top"), 0);
});

Deno.test("slotOrder: by angle, then connector, then from before to, without changing the input", () => {
  const ends: PendingEnd[] = [
    { connector: 2, end: "to", angle: 0 },
    { connector: 1, end: "from", angle: 0.5 },
    { connector: 2, end: "from", angle: 0 },
    { connector: 0, end: "to", angle: 0 },
  ];
  const copy = structuredClone(ends);
  const ordered = slotOrder(ends).map((end) => `${end.connector}${end.end}`);
  assertEquals(ordered, ["0to", "2from", "2to", "1from"]);
  assertEquals(ends, copy);
  assertEquals(slotOrder([]), []);
});

Deno.test("sides: a chain faces right to left and uses the sides' names", () => {
  const nodes = [node("a"), node("b", 300, 0), node("c", 600, 0)];
  const { choices, refused } = chooseConnectorSides(nodes, [edge("a", "b"), edge("b", "c")]);
  assertEquals(refused, null);
  assertEquals(choices.length, 2);
  assertEquals(choiceOf(choices, "a", "b"), {
    from: "a",
    to: "b",
    fromSide: "right",
    toSide: "left",
    fromAnchor: "right",
    toAnchor: "left",
  });
  assertEquals(choiceOf(choices, "b", "c").fromAnchor, "right");
});

Deno.test("sides: a flow running down uses bottom to top", () => {
  const { choices } = chooseConnectorSides([node("a"), node("b", 0, 300)], [edge("a", "b")]);
  assertEquals(present(choices[0], "choice").fromSide, "bottom");
  assertEquals(present(choices[0], "choice").toSide, "top");
});

Deno.test("sides: three children to the right are spread top to bottom and do not cross", () => {
  const nodes = [
    node("root", 0, 100),
    node("up", 300, 0),
    node("mid", 300, 100),
    node("low", 300, 200),
  ];
  // Listed in a scrambled order, so only the angle can put them right.
  const edges = [edge("root", "low"), edge("root", "up"), edge("root", "mid")];
  const { choices } = chooseConnectorSides(nodes, edges);
  assertEquals(choiceOf(choices, "root", "up").fromAnchor, { x: 1, y: 0.25 });
  assertEquals(choiceOf(choices, "root", "mid").fromAnchor, { x: 1, y: 0.5 });
  assertEquals(choiceOf(choices, "root", "low").fromAnchor, { x: 1, y: 0.75 });
  assertEquals(choiceOf(choices, "root", "up").toAnchor, "left");
});

Deno.test("sides: three feeders from above arrive left to right in the order they stand", () => {
  const nodes = [node("l", 0, 0), node("m", 200, 0), node("r", 400, 0), node("sink", 200, 300)];
  const { choices } = chooseConnectorSides(nodes, [
    edge("r", "sink"),
    edge("l", "sink"),
    edge("m", "sink"),
  ]);
  assertEquals(choiceOf(choices, "l", "sink").toAnchor, { x: 0.25, y: 0 });
  assertEquals(choiceOf(choices, "m", "sink").toAnchor, { x: 0.5, y: 0 });
  assertEquals(choiceOf(choices, "r", "sink").toAnchor, { x: 0.75, y: 0 });
});

Deno.test("sides: an end and its reverse on one pair of blocks take two slots", () => {
  const { choices } = chooseConnectorSides([node("a"), node("b", 300, 0)], [
    edge("a", "b"),
    edge("b", "a"),
  ]);
  assertEquals(choices.length, 2);
  // a's right side holds a's start and b's arrival: two ends, two slots.
  const forward = choiceOf(choices, "a", "b");
  const backward = choiceOf(choices, "b", "a");
  assertEquals(forward.fromSide, "right");
  assertEquals(backward.toSide, "right");
  assert(JSON.stringify(forward.fromAnchor) !== JSON.stringify(backward.toAnchor));
});

Deno.test("sides: no blocks, no connectors and one block answer nothing and refuse nothing", () => {
  assertEquals(chooseConnectorSides([], []), { choices: [], refused: null });
  assertEquals(chooseConnectorSides([], [edge("a", "b")]), { choices: [], refused: null });
  assertEquals(chooseConnectorSides([node("a")], []), { choices: [], refused: null });
  assertEquals(chooseConnectorSides([node("a")], [edge("a", "a")]).choices, []);
});

Deno.test("sides: a self loop, a missing block and a repeated connector are passed over", () => {
  const nodes = [node("a"), node("b", 300, 0)];
  const edges = [edge("a", "a"), edge("a", "ghost"), edge("a", "b"), edge("a", "b")];
  const { choices } = chooseConnectorSides(nodes, edges);
  assertEquals(choices.length, 1);
  assertEquals(present(choices[0], "choice").fromAnchor, "right");
});

Deno.test("sides: a block given twice is joined by no connector", () => {
  const nodes = [node("a"), node("a", 500, 500), node("b", 300, 0)];
  assertEquals(chooseConnectorSides(nodes, [edge("a", "b")]).choices, []);
});

Deno.test("sides: a cycle and pieces apart are all answered", () => {
  const nodes = [
    node("a"),
    node("b", 300, 0),
    node("c", 150, 300),
    node("x", 2000, 0),
    node("y", 2300, 0),
  ];
  const edges = [edge("a", "b"), edge("b", "c"), edge("c", "a"), edge("x", "y")];
  const { choices } = chooseConnectorSides(nodes, edges);
  assertEquals(choices.length, 4);
  for (const choice of choices) {
    assertEquals(choice.toSide, oppositeSide(present(choice.fromSide, "side")));
  }
});

Deno.test("sides: a block with no number for a place or size leaves its connectors auto", () => {
  const broken = [
    node("n", Number.NaN),
    node("i", Number.POSITIVE_INFINITY),
    node("w", 0, 0, Number.NaN),
    node("h", 0, 0, 100, Number.NEGATIVE_INFINITY),
    node("neg", 0, 0, -5, 10),
    node("huge", MAX_SIDE_COORDINATE * 2),
    node("max", Number.MAX_VALUE),
  ];
  const nodes = [node("ok", 0, 0), ...broken];
  const edges = broken.map((one) => edge("ok", one.id));
  const { choices, refused } = chooseConnectorSides(nodes, edges);
  assertEquals(refused, null);
  assertEquals(choices.length, broken.length);
  for (const choice of choices) {
    assertEquals(choice.fromAnchor, "auto");
    assertEquals(choice.toAnchor, "auto");
    assertEquals(choice.fromSide, null);
    assertEquals(choice.toSide, null);
  }
});

Deno.test("sides: places at the limit of the coordinate range still answer a side", () => {
  const nodes = [
    node("a", -MAX_SIDE_COORDINATE, 0),
    node("b", MAX_SIDE_COORDINATE, 0),
  ];
  const { choices } = chooseConnectorSides(nodes, [edge("a", "b")]);
  assertEquals(present(choices[0], "choice").fromSide, "right");
});

Deno.test("sides: negative zero and tiny sizes give the same answer as zero", () => {
  const plain = chooseConnectorSides([node("a"), node("b", 300, 0)], [edge("a", "b")]);
  const odd = chooseConnectorSides([node("a", -0, -0), node("b", 300, -0, 100, 50)], [
    edge("a", "b"),
  ]);
  assertEquals(odd, plain);
});

Deno.test("sides: hostile: ids named like inherited properties are plain ids", () => {
  for (const word of PROTOTYPE_WORDS) {
    expectPrototypeUntouched(() => {
      const nodes = [node(word), node(`${word}2`, 300, 0), node("plain", 0, 300)];
      const { choices } = chooseConnectorSides(nodes, [
        edge(word, `${word}2`),
        edge(word, "plain"),
        edge("plain", word),
      ]);
      assertEquals(choices.length, 3);
      assertEquals(choiceOf(choices, word, `${word}2`).fromSide, "right");
      assertEquals(choiceOf(choices, word, "plain").fromSide, "bottom");
    });
  }
});

Deno.test("sides: hostile: look-alike ids are different blocks", () => {
  const nodes = [node("a"), node("а", 300, 0), node("a​", 0, 300)];
  const { choices } = chooseConnectorSides(nodes, [edge("a", "а"), edge("a", "a​")]);
  assertEquals(choices.length, 2);
  assertEquals(choiceOf(choices, "a", "а").fromSide, "right");
  assertEquals(choiceOf(choices, "a", "a​").fromSide, "bottom");
});

Deno.test("sides: hostile: markup-shaped ids come back as the text they are", () => {
  const id = "<img src=x onerror=alert(1)>";
  const { choices } = chooseConnectorSides([node(id), node("b", 300, 0)], [edge(id, "b")]);
  assertEquals(present(choices[0], "choice").from, id);
});

Deno.test("sides: hostile: 5,000 blocks and 15,000 connectors answer inside the time budget", () => {
  const count = 5_000;
  const nodes = Array.from(
    { length: count },
    (_, at) => node(`b${at}`, (at % 100) * 300, Math.floor(at / 100) * 200),
  );
  const edges = Array.from(
    { length: 3 * count },
    (_, at) => edge(`b${(at * 7919) % count}`, `b${(at * 104_729 + 1) % count}`),
  );
  const started = performance.now();
  const { choices, refused } = chooseConnectorSides(nodes, edges);
  const took = performance.now() - started;
  assertEquals(refused, null);
  assert(choices.length > 1_000);
  assertFasterThan(took, 2_000, `5,000 blocks took ${took} ms`);
});

Deno.test("sides: hostile: a star of 5,000 ends on one block stays quick and slotted apart", () => {
  const count = 5_000;
  const nodes = [
    node("hub", 0, 0, 100, 1_000_000),
    ...Array.from({ length: count }, (_, at) => node(`s${at}`, 1000, at * 60)),
  ];
  const edges = nodes.slice(1).map((one) => edge("hub", one.id));
  const started = performance.now();
  const { choices } = chooseConnectorSides(nodes, edges);
  assertFasterThan(performance.now() - started, 2_000, "the time limit");
  const fractions = choices.map((one) => {
    const anchor = one.fromAnchor;
    return typeof anchor === "object" ? anchor.y : -1;
  });
  assertEquals(new Set(fractions).size, count);
  // Top to bottom blocks get slots top to bottom.
  assertEquals([...fractions].sort((one, other) => one - other), fractions);
});

Deno.test("sides: hostile: over the block budget is refused by name", () => {
  const nodes = Array.from({ length: MAX_SIDE_BLOCKS + 1 }, (_, at) => node(`b${at}`, at));
  assertEquals(chooseConnectorSides(nodes, []), { choices: [], refused: "too-many-blocks" });
});

Deno.test("sides: hostile: over the connector budget is refused without reading it all", () => {
  let read = 0;
  function* endless() {
    for (;;) {
      read++;
      yield edge("a", "b");
    }
  }
  const result = chooseConnectorSides([node("a"), node("b", 300, 0)], endless());
  assertEquals(result, { choices: [], refused: "too-many-connectors" });
  assertEquals(read, MAX_SIDE_CONNECTORS + 1);
});

Deno.test("sides: the same input answers the same way, and nothing given is changed", () => {
  const nodes = Array.from({ length: 300 }, (_, at) => node(`b${at}`, (at * 37) % 900, at * 11));
  const edges = Array.from({ length: 900 }, (_, at) => edge(`b${at % 300}`, `b${(at * 7) % 300}`));
  const nodesBefore = structuredClone(nodes);
  const edgesBefore = structuredClone(edges);
  const first = chooseConnectorSides(nodes, edges);
  const second = chooseConnectorSides(nodes, edges);
  assertEquals(first, second);
  assertEquals(nodes, nodesBefore);
  assertEquals(edges, edgesBefore);
});

Deno.test("sides: an end on the side facing is always on the opposite side at the other block", () => {
  const nodes = Array.from(
    { length: 60 },
    (_, at) => node(`b${at}`, (at * 173) % 1000, (at * 91) % 800),
  );
  const edges = Array.from(
    { length: 200 },
    (_, at) => edge(`b${at % 60}`, `b${(at * 13 + 1) % 60}`),
  );
  for (const choice of chooseConnectorSides(nodes, edges).choices) {
    assertEquals(choice.toSide, oppositeSide(present(choice.fromSide, "side")));
  }
});
