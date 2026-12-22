/**
 * @module
 * `board.block.info` (#227, ADR-0226): a row per block named with its kind, place, lock and both
 * stamps (null for a block written before stamps), a count per kind, a refusal naming the first
 * missing block; the command is a registered read that changes nothing; its input refuses an
 * empty, repeated, oversized or hostile list.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  countByKind,
  createRegistry,
  detailsAnswer,
  InputError,
  MAX_DETAIL_BLOCKS,
} from "../module.ts";

/**
 * A reply holding blocks, the shape of the board's read.
 */
function reply(blocks: readonly Record<string, unknown>[]) {
  return Reflect.apply(Object, undefined, [{ type: "blocks", blocks }]);
}

/**
 * A block as the board reads it, with the stamps given.
 */
function view(id: string, kind: string, extra: Record<string, unknown> = {}) {
  return { id, kind, x: 1, y: 2, w: 3, h: 4, parent: null, z: "V1", locked: false, ...extra };
}

/**
 * A row of the answer: the block's place, its stacking key as `order`, and the stamps given.
 */
function details(id: string, kind: string, extra: Record<string, unknown>) {
  const { z: order, ...rest } = view(id, kind, extra);
  return { ...rest, order };
}

const ANA = { kind: "person", name: "Ana", at: 10 };

Deno.test("block details: a row per block in the order named, and a count per kind", () => {
  const answer = detailsAnswer(
    ["b", "a", "c"],
    reply([
      view("a", "sticky", { created: ANA, edited: ANA }),
      view("b", "note"),
      view("c", "sticky", { locked: true, parent: "f" }),
    ]),
  );
  assert(answer.ok);
  assertEquals(answer.value, {
    blocks: [
      details("b", "note", { created: null, edited: null }),
      details("a", "sticky", { created: ANA, edited: ANA }),
      details("c", "sticky", { locked: true, parent: "f", created: null, edited: null }),
    ],
    kinds: [{ kind: "note", count: 1 }, { kind: "sticky", count: 2 }],
  });
});

Deno.test("block details: the first missing block is refused by id", () => {
  const answer = detailsAnswer(["a", "gone"], reply([view("a", "note")]));
  assert(!answer.ok);
  assertEquals(answer.code, "missing");
  assert(answer.message.includes("gone"));
});

Deno.test("block details: counting by kind keeps inherited names as kinds", async () => {
  await expectPrototypeUntouched(() => {
    const counts = countByKind([...PROTOTYPE_WORDS, ...PROTOTYPE_WORDS]);
    assertEquals(counts.length, new Set(PROTOTYPE_WORDS).size);
    for (const entry of counts) assertEquals(entry.count, 2);
  });
  assertEquals(countByKind([]), []);
});

Deno.test("block details: the command is a registered read that asks for the blocks named", () => {
  const command = createRegistry().get("board.block.info");
  assert(command !== undefined && command.kind === "request");
  assertEquals(command.effect, "read");
  const input = command.input.read({ ids: ["a", "b"] }, "input");
  assertEquals(command.request(input), { type: "read", blocks: ["a", "b"] });
});

Deno.test("block details: an empty, repeated, oversized or hostile list is refused", () => {
  const command = createRegistry().get("board.block.info");
  assert(command !== undefined && command.kind === "request");
  // Each of these fails a different rule of the input: presence, length, uniqueness, shape.
  const refused: unknown[] = [
    {},
    { ids: [] },
    { ids: ["a", "a"] },
    { ids: Array.from({ length: MAX_DETAIL_BLOCKS + 1 }, (_, at) => `b${at}`) },
    { ids: "a" },
    { ids: [7] },
    { ids: ["a"], extra: 1 },
    null,
    "a",
  ];
  for (const value of refused) {
    assertThrows(
      () => command.input.read(value, "input"),
      InputError,
      undefined,
      JSON.stringify(value)?.slice(0, 40),
    );
  }
  assert(
    command.input.read(
      { ids: Array.from({ length: MAX_DETAIL_BLOCKS }, (_, at) => `b${at}`) },
      "input",
    ),
  );
});
