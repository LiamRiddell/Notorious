/**
 * @module
 * Reactions in an import (#894, ADR-0184): a file's `notoriousReactions` are claims. Only a
 * reaction that names the importer becomes a `board.block.react` call, after the block's add; one
 * naming anybody else is dropped, so an import never reacts on another person's behalf; with no
 * known importer nothing is made. Hostile: forged names, names like inherited properties, claims
 * past the cap, and values of the wrong shape.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { importJsonCanvas } from "@notorious/model/import";
import type { Reactor } from "@notorious/protocol";
import { importCalls, MAX_IMPORTED_REACTIONS } from "../src/importBoard.ts";

const ANA: Reactor = { kind: "person", name: "Ana" };
const THUMBS_UP = "\u{1F44D}";
const HEART = "\u2764\uFE0F";

/**
 * Ids in the form the board takes.
 */
function counter(prefix: string): () => string {
  let next = 0;
  return () => `${prefix}${String(next++).padStart(12, "0")}`;
}

/**
 * The calls an import of one text node holding `reactions` makes for `self`.
 */
function callsFor(reactions: unknown, self: Reactor | null): readonly string[] {
  const text = JSON.stringify({
    nodes: [{
      id: "a",
      type: "text",
      text: "x",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      notoriousReactions: reactions,
    }],
    edges: [],
  });
  const result = importJsonCanvas(text);
  assert(result.ok);
  return importCalls(result, { x: 0, y: 0 }, counter("b"), counter("c"), self).calls.map((call) =>
    `${call.command}:${JSON.stringify(call.input["emoji"] ?? "")}`
  );
}

Deno.test("import reactions: the importer's own reaction is made after the add", () => {
  const calls = callsFor([{ emoji: THUMBS_UP, by: [ANA, { kind: "person", name: "Bo" }] }], ANA);
  assertEquals(calls, ['board.block.add:""', `board.block.react:${JSON.stringify(THUMBS_UP)}`]);
});

Deno.test("import reactions: a reaction naming somebody else is never made", () => {
  const calls = callsFor([{ emoji: THUMBS_UP, by: [{ kind: "person", name: "Bo" }] }], ANA);
  assertEquals(calls, ['board.block.add:""']);
  // The same name as an agent is a different reactor.
  const agent = callsFor([{ emoji: HEART, by: [{ kind: "agent", name: "Ana" }] }], ANA);
  assertEquals(agent, ['board.block.add:""']);
});

Deno.test("import reactions: nothing is made before the importer is known", () => {
  assertEquals(callsFor([{ emoji: THUMBS_UP, by: [ANA] }], null), ['board.block.add:""']);
});

Deno.test("import reactions: values of the wrong shape read as no reactions", () => {
  for (
    const value of [null, 7, "x", {}, [null], [{ emoji: 1, by: [ANA] }], [{
      emoji: "no",
      by: [ANA],
    }]]
  ) {
    assertEquals(callsFor(value, ANA), ['board.block.add:""'], JSON.stringify(value));
  }
});

Deno.test("import reactions: claims past the cap make no more than the cap", () => {
  const nodes = Array.from({ length: MAX_IMPORTED_REACTIONS + 50 }, (_, at) => ({
    id: `n${at}`,
    type: "text",
    text: "x",
    x: at,
    y: 0,
    width: 10,
    height: 10,
    notoriousReactions: [{ emoji: THUMBS_UP, by: [ANA] }],
  }));
  const result = importJsonCanvas(JSON.stringify({ nodes, edges: [] }));
  assert(result.ok);
  const { calls } = importCalls(result, { x: 0, y: 0 }, counter("b"), counter("c"), ANA);
  assertEquals(
    calls.filter((call) => call.command === "board.block.react").length,
    MAX_IMPORTED_REACTIONS,
  );
});

Deno.test("import reactions: names like inherited properties are ordinary names", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const by = [{ kind: "person", name: word }];
      assertEquals(callsFor([{ emoji: THUMBS_UP, by }], ANA).length, 1, word);
      const self: Reactor = { kind: "person", name: word };
      assertEquals(callsFor([{ emoji: THUMBS_UP, by }], self).length, 2, word);
    }
  });
});
