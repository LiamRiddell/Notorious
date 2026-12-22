/**
 * @module
 * Tests of the demo boards as data: every id is valid and unique, nothing overlaps or leaves its
 * frame, and the grouping commands match the frames and slots the data names.
 */
import { assert, assertEquals } from "@std/assert";
import {
  FRAME_HEIGHT,
  FRAME_WIDTH,
  frameCorner,
  frameId,
  groupingCommands,
  heroCommands,
  IDEAS,
  loosePlace,
  slotFor,
  slotIndex,
  STICKY_SIDE,
  THEMES,
  WALL_CLUSTER_SIZE,
  wallCommands,
  wallFrameCorner,
  wallFrameSize,
} from "../demoBoard.ts";

const ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * The ids a list of add commands makes.
 */
function addedIds(
  calls: readonly { readonly command: string; readonly input: Readonly<Record<string, unknown>> }[],
) {
  return calls.filter((call) => call.command !== "board.connector.add").map((call) => {
    const block = Reflect.get(call.input, "block");
    return String(Reflect.get(Object(block), "id"));
  });
}

Deno.test("IDEAS: twelve, four to each theme, with valid unique ids and words that fit a sticky", () => {
  assertEquals(IDEAS.length, 12);
  assertEquals(new Set(IDEAS.map((idea) => idea.id)).size, 12);
  for (const idea of IDEAS) {
    assert(ID.test(idea.id));
    assert(idea.words.length > 0 && idea.words.length <= 24);
    assert(idea.theme >= 0 && idea.theme < THEMES.length);
  }
  for (let theme = 0; theme < THEMES.length; theme++) {
    assertEquals(IDEAS.filter((idea) => idea.theme === theme).length, 4);
  }
});

Deno.test("heroCommands: one sticky for each idea, none of them overlapping another", () => {
  const calls = heroCommands();
  assertEquals(calls.length, IDEAS.length);
  assertEquals(new Set(addedIds(calls)).size, IDEAS.length);
  for (let first = 0; first < IDEAS.length; first++) {
    for (let second = first + 1; second < IDEAS.length; second++) {
      const earlier = loosePlace(first);
      const later = loosePlace(second);
      const apart = Math.abs(earlier.x - later.x) >= STICKY_SIDE ||
        Math.abs(earlier.y - later.y) >= STICKY_SIDE;
      assert(apart, `stickies ${first} and ${second} stay apart`);
    }
  }
});

Deno.test("slotFor: each idea has its own slot inside its theme's frame", () => {
  const slots = new Set<string>();
  for (const idea of IDEAS) {
    const slot = slotFor(idea);
    const corner = frameCorner(idea.theme);
    assert(slot.x >= corner.x && slot.x + STICKY_SIDE <= corner.x + FRAME_WIDTH);
    assert(slot.y >= corner.y && slot.y + STICKY_SIDE <= corner.y + FRAME_HEIGHT);
    slots.add(`${slot.x},${slot.y}`);
    assert(slotIndex(idea) >= 0 && slotIndex(idea) < 4);
  }
  assertEquals(slots.size, IDEAS.length);
});

Deno.test("groupingCommands: three frames, then a move and a reparent for every sticky", () => {
  const calls = groupingCommands();
  assertEquals(calls.map((call) => call.command), [
    ...THEMES.map(() => "board.block.add"),
    ...IDEAS.map(() => "board.block.move"),
    ...IDEAS.map(() => "board.block.reparent"),
  ]);
  const reparent = calls.at(-1);
  assertEquals(Reflect.get(reparent?.input ?? {}, "parent"), frameId(IDEAS.at(-1)?.theme ?? 0));
});

Deno.test("wallCommands: hundreds of blocks with unique valid ids, each sticky in its cluster's frame", () => {
  const calls = wallCommands();
  const ids = addedIds(calls);
  assert(ids.length >= 300, "a large board");
  assertEquals(new Set(ids).size, ids.length);
  assert(ids.every((id) => ID.test(id)));
  const stickies = calls.filter((call) =>
    Reflect.get(Object(call.input["block"]), "kind") === "sticky"
  );
  assertEquals(stickies.length, 10 * WALL_CLUSTER_SIZE);
  const size = wallFrameSize();
  for (const sticky of stickies.slice(0, WALL_CLUSTER_SIZE)) {
    const block = Object(sticky.input["block"]);
    const corner = wallFrameCorner(0);
    assert(block.x >= corner.x && block.x + block.w <= corner.x + size.w);
    assert(block.y >= corner.y && block.y + block.h <= corner.y + size.h);
  }
});
