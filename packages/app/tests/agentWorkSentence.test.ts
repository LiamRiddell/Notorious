/**
 * @module
 * What a screen reader hears of an agent at work on a block (#3206, part C of #1888): "agent Ana
 * is working" after the block's name and counts, only while the agent holds the block's lock and is
 * on the board, said once when it starts and once when it ends. Hostile: names with direction
 * marks and ten thousand letters, an agent that leaves holding its lock, two agents on two
 * blocks, prototype names, and a board of ten thousand blocks.
 */
import "#every-plugin-page";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import {
  MIRROR_NAME,
  mirrorOf,
  workingAgent,
  workingBlocks,
  workWords,
} from "../src/boardMirror.ts";

/**
 * A sticky held by `owner`.
 */
function held(id: string, owner: SceneBlock["lockedBy"], text = "Idea"): SceneBlock {
  return {
    id,
    kind: "sticky",
    x: 0,
    y: 0,
    w: 200,
    h: 100,
    title: "",
    text,
    parent: null,
    collapsed: false,
    z: id,
    locked: false,
    lockedBy: owner,
    style: { ...NO_STYLE, fill: "yellow" },
  };
}

const ANA = { kind: "agent", name: "Ana" } as const;

Deno.test("an agent holding a block, on the board, reads as working after the name and facts", () => {
  const entry = mirrorOf(
    [held("a", ANA)],
    ["a"],
    undefined,
    undefined,
    null,
    undefined,
    undefined,
    new Set(["Ana"]),
  )
    .entries[0];
  assertEquals(entry?.name, "Sticky, Idea, Yellow, agent Ana is working");
  // The place and the lock stay in the description, where every other state is.
  assert(entry?.description.includes("Locked by Ana"));
});

Deno.test("no presence, an absent agent or a person's lock is never work", () => {
  const sticky = held("a", ANA);
  assertEquals(workingAgent(sticky, null), null);
  assertEquals(workingAgent(sticky, new Set()), null);
  assertEquals(workingAgent(sticky, new Set(["Ben"])), null);
  assertEquals(workingAgent(held("a", { kind: "person", name: "Ana" }), new Set(["Ana"])), null);
  assertEquals(workingAgent(held("a", null), new Set(["Ana"])), null);
  const plain = mirrorOf([sticky], ["a"]).entries[0];
  assertEquals(plain?.name, "Sticky, Idea, Yellow");
});

Deno.test("an agent that leaves with its lock held stops working at once", () => {
  const blocks = [held("a", ANA)];
  const was = workingBlocks(blocks, new Set(["Ana"]));
  const now = workingBlocks(blocks, new Set());
  assertEquals([...now], []);
  assertEquals(workWords(was, now, blocks), "Agent Ana is done with Sticky, Idea, Yellow");
});

Deno.test("work is said once when it starts and once when it ends, never while it goes on", () => {
  const blocks = [held("a", ANA)];
  const none = new Map<string, string>();
  const on = workingBlocks(blocks, new Set(["Ana"]));
  assertEquals(workWords(none, on, blocks), "Agent Ana is working on Sticky, Idea, Yellow");
  assertEquals(workWords(on, on, blocks), "");
  assertEquals(workWords(on, none, blocks), "Agent Ana is done with Sticky, Idea, Yellow");
  assertEquals(workWords(none, none, blocks), "");
});

Deno.test("two agents on two blocks are two sentences, a block that left says nothing", () => {
  const blocks = [held("a", ANA), held("b", { kind: "agent", name: "Bo" }, "Plan")];
  const on = workingBlocks(blocks, new Set(["Ana", "Bo"]));
  assertEquals(
    workWords(new Map(), on, blocks),
    "Agent Ana is working on Sticky, Idea, Yellow. Agent Bo is working on Sticky, Plan, Yellow",
  );
  assertEquals(
    workWords(on, new Map(), blocks.slice(0, 1)),
    "Agent Ana is done with Sticky, Idea, Yellow",
  );
  // A change of agent on one block says the new agent's start only.
  const swapped = new Map([["a", "Bo"]]);
  assertEquals(
    workWords(new Map([["a", "Ana"]]), swapped, blocks),
    "Agent Bo is working on Sticky, Idea, Yellow",
  );
});

Deno.test("hostile agent names are read as text and cut", () => {
  const long = "x".repeat(10_000);
  for (const name of [long, "\u202EAna\u200B", "<script>alert(1)</script>", ...PROTOTYPE_WORDS]) {
    const blocks = [held("a", { kind: "agent", name })];
    const entry =
      mirrorOf(blocks, ["a"], undefined, undefined, null, undefined, undefined, new Set([name]))
        .entries[0];
    assert((entry?.name.length ?? 0) <= MIRROR_NAME, name.slice(0, 10));
    assert(!/[\u202E\u200B]/.test(entry?.name ?? ""), name.slice(0, 10));
    const words = workWords(new Map(), workingBlocks(blocks, new Set([name])), blocks);
    assert(words.length < 600, name.slice(0, 10));
  }
});

Deno.test("a board of ten thousand held blocks builds one window of words", () => {
  const many = Array.from({ length: 10_000 }, (_, at) => held(`b${at}`, ANA));
  const mirror = mirrorOf(
    many,
    [],
    undefined,
    undefined,
    null,
    undefined,
    undefined,
    new Set(["Ana"]),
  );
  assert(mirror.entries.length <= 50);
});
