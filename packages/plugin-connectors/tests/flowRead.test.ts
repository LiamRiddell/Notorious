/**
 * @module
 * `board.flow.read` and the answer it makes from a read of the whole board (#530): its input at
 * and past its bounds, the request it sends, and `flowAnswer` over a reply with free ends, a loop,
 * a connector to a block the read left out, a block that is missing, and blocks named like
 * inherited properties.
 */
import "#plugin-words";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { BlocksMessage } from "@notorious/protocol";
import { vaultBoardsOf } from "@notorious/model/blocks";
import { createRegistry, MAX_FLOW_DEPTH } from "@notorious/commands";
import { CONNECTORS_COMMANDS, FLOW_READ_INPUT, flowAnswer } from "../commands.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A note as a read answers it.
 */
function note(id: string, title = `Step ${id}`) {
  return {
    id,
    kind: "note" as const,
    x: 0,
    y: 0,
    w: 300,
    h: 200,
    title,
    text: "",
    parent: null,
    collapsed: false,
    style: {},
    z: "",
    locked: false,
    lockedBy: null,
  };
}

/**
 * A connector as a read answers it, from and to a block or a free end.
 */
function line(id: string, from: string | { x: number; y: number }, to: typeof from) {
  return { id, from, to, label: "", z: "", fromAnchor: "auto" as const, toAnchor: "auto" as const };
}

/**
 * A reply to a read of the whole board holding `blocks` and `connectors`.
 */
function replyOf(
  blocks: BlocksMessage["blocks"],
  connectors: BlocksMessage["connectors"],
): BlocksMessage {
  return { type: "blocks", id: 1, board: BOARD, seq: 4, blocks, connectors };
}

/**
 * a feeds b, b feeds c and itself, and a line runs from c to a point on the board.
 */
const REPLY = replyOf([note("a"), note("b"), note("c")], [
  line("l1", "a", "b"),
  line("l2", "b", "c"),
  line("loop", "b", "b"),
  line("loose", "c", { x: 900, y: 900 }),
]);

Deno.test("flow read: the command reads the whole board and answers through flowAnswer", () => {
  const command = createRegistry([CONNECTORS_COMMANDS]).get("board.flow.read");
  assert(command?.kind === "request" && command.answer !== undefined);
  assertEquals(command.effect, "read");
  const input = command.input.read({ block: "b" }, "input");
  assertEquals(command.request(input), { type: "read", blocks: null });
  assertEquals(command.answer(input, REPLY, vaultBoardsOf([])), flowAnswer({ block: "b" }, REPLY));
});

Deno.test("flow read: the blocks next to a block, and every block reached its way", () => {
  // Both ways one connector deep, unless asked: b's loop makes it its own incomer and outgoer.
  assertEquals(flowAnswer({ block: "b" }, REPLY), {
    ok: true,
    value: {
      block: "b",
      direction: "both",
      depth: 1,
      incomers: ["a", "b"],
      outgoers: ["c", "b"],
      reached: [
        { id: "c", depth: 1, kind: "note", title: "Step c" },
        { id: "a", depth: 1, kind: "note", title: "Step a" },
      ],
      connectors: ["l1", "l2", "loop"],
      // Nothing is folded; folding b alone would put away c, which only b feeds.
      folded: false,
      foldsAway: ["c"],
      hidden: [],
    },
  });
  // Out from a, two connectors deep; into a, which nothing feeds, reaches nothing.
  const out = flowAnswer({ block: "a", direction: "out", depth: 2 }, REPLY);
  assert(out.ok);
  assertEquals(out.value["reached"], [
    { id: "b", depth: 1, kind: "note", title: "Step b" },
    { id: "c", depth: 2, kind: "note", title: "Step c" },
  ]);
  const into = flowAnswer({ block: "a", direction: "in", depth: MAX_FLOW_DEPTH }, REPLY);
  assert(into.ok);
  assertEquals([into.value["reached"], into.value["connectors"]], [[], []]);
});

Deno.test("flow read: a fold names what it puts away, with what a hidden frame holds", () => {
  // a feeds b and c; b feeds d, which holds e; c is also fed by s, which is shown.
  const frame = { ...note("d"), kind: "frame" as const };
  const reply = replyOf(
    [
      { ...note("a"), folded: true },
      note("b"),
      note("c"),
      frame,
      { ...note("e"), parent: "d" },
      note(
        "s",
      ),
    ],
    [line("l1", "a", "b"), line("l2", "a", "c"), line("l3", "b", "d"), line("l4", "s", "c")],
  );
  const answer = flowAnswer({ block: "a", direction: "out", depth: 3 }, reply);
  assert(answer.ok);
  assertEquals(answer.value["folded"], true);
  // b and d only a flows into, and e inside d; c stays, since s feeds it too.
  assertEquals(answer.value["foldsAway"], ["b", "d", "e"]);
  assertEquals(answer.value["hidden"], ["b", "d"]);
  // Read from the shown block s, the fold upstream hides none of what it reaches.
  const fromS = flowAnswer({ block: "s", direction: "out" }, reply);
  assert(fromS.ok);
  assertEquals([fromS.value["folded"], fromS.value["foldsAway"], fromS.value["hidden"]], [
    false,
    [],
    [],
  ]);
});

Deno.test("flow read: a block the board does not hold is refused as missing", () => {
  assertEquals(flowAnswer({ block: "zz" }, REPLY), {
    ok: false,
    code: "missing",
    message: "no block zz",
  });
  // A connector may still name it: the read left out a block of a kind this build cannot read.
  const unread = replyOf([note("a")], [line("l1", "a", "ghost"), line("l2", "ghost", "a")]);
  const answer = flowAnswer({ block: "a", depth: 3 }, unread);
  assert(answer.ok);
  assertEquals(
    [answer.value["incomers"], answer.value["outgoers"], answer.value["reached"]],
    [[], [], []],
  );
});

Deno.test("flow read: the input at its bounds, and refused past them by name", () => {
  // A depth of 1 and of every block a board may hold are read as given.
  assertEquals(FLOW_READ_INPUT.read({ block: "a", direction: "in", depth: 1 }, "input"), {
    block: "a",
    direction: "in",
    depth: 1,
  });
  assertEquals(
    FLOW_READ_INPUT.read({ block: "a", depth: MAX_FLOW_DEPTH }, "input").depth,
    MAX_FLOW_DEPTH,
  );
  // Each refusal names the field that is wrong.
  for (
    const [wrong, field] of [
      [{ block: "a", depth: 0 }, "depth"],
      [{ block: "a", depth: MAX_FLOW_DEPTH + 1 }, "depth"],
      [{ block: "a", depth: 2.5 }, "depth"],
      [{ block: "a", depth: Number.NaN }, "depth"],
      [{ block: "a", depth: Number.POSITIVE_INFINITY }, "depth"],
      [{ block: "a", direction: "up" }, "direction"],
      [{ block: "a​" }, "block"],
      [{ block: "x".repeat(65) }, "block"],
      [{}, "block"],
    ] as const
  ) {
    assertThrows(() => FLOW_READ_INPUT.read(wrong, "input"), Error, field);
  }
});

Deno.test("flow read: hostile: blocks and connectors named like inherited properties", async () => {
  await expectPrototypeUntouched(() => {
    const words = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word));
    const connectors = words.slice(1).map((word, index) => line(word, words[index] ?? "", word));
    const reply = replyOf(words.map((word) => note(word, word)), connectors);
    const answer = flowAnswer({ block: "__proto__", direction: "out", depth: 50 }, reply);
    assert(answer.ok);
    const reached = answer.value["reached"];
    assertEquals(Array.isArray(reached) ? reached.length : 0, words.length - 1);
    assertEquals(answer.value["connectors"], words.slice(1));
    assertEquals(flowAnswer({ block: "polluted" }, reply).ok, false);
  });
});

Deno.test("flow read: hostile: a title shaped like markup is answered as text", () => {
  const reply = replyOf([note("a"), note("b", "<img src=x onerror=alert(1)>")], [
    line("l1", "a", "b"),
  ]);
  const answer = flowAnswer({ block: "a" }, reply);
  assert(answer.ok);
  assertEquals(answer.value["reached"], [{
    id: "b",
    depth: 1,
    kind: "note",
    title: "<img src=x onerror=alert(1)>",
  }]);
});
