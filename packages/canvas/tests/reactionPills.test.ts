/**
 * @module
 * The reaction pills under a block (#232, ADR-0184): the count text for ordinary, boundary and
 * hostile counts, where the pills sit at every zoom and pan (left to right from the block's left
 * edge, below it, lower when a fold count sits there), which are the viewer's own, which pill a
 * press finds (the last row on top, none at a point that is no number), and that a camera or
 * rectangle that is no number draws nothing.
 */
import { assert, assertEquals } from "@std/assert";
import type { Reaction, Reactor } from "@notorious/model/blocks";
import type { Camera } from "../src/camera.ts";
import {
  MOST_COUNTED,
  REACTION_PILL_GAP,
  REACTION_PILL_HEIGHT,
  REACTION_ROW_GAP,
  reactionCountText,
  reactionPillAt,
  reactionPills,
  type ReactionRow,
} from "../src/reactionPills.ts";
import { assertFasterThan } from "#test-kit";

const HOME: Camera = { x: 0, y: 0, zoom: 1 };
const ANA: Reactor = { kind: "person", name: "Ana" };
const BO: Reactor = { kind: "person", name: "Bo" };
const THUMBS_UP = "\u{1F44D}";
const HEART = "\u2764\uFE0F";

/**
 * A row under a block at 100, 100 sized 200 by 100, holding `reactions`.
 */
function row(reactions: readonly Reaction[], lowered = false): ReactionRow {
  return { id: "s1", rect: { x: 100, y: 100, w: 200, h: 100 }, reactions, lowered };
}

const BOTH: readonly Reaction[] = [
  { emoji: THUMBS_UP, by: [ANA, BO] },
  { emoji: HEART, by: [BO] },
];

Deno.test("reaction pills: the count reads as a figure, capped, and 1 for no honest count", () => {
  assertEquals(reactionCountText(1), "1");
  assertEquals(reactionCountText(42), "42");
  assertEquals(reactionCountText(MOST_COUNTED), String(MOST_COUNTED));
  assertEquals(reactionCountText(MOST_COUNTED + 1), `${MOST_COUNTED}+`);
  for (const bad of [0, -1, 0.5, Number.NaN, Infinity, -Infinity, 2 ** 53, -0]) {
    assertEquals(reactionCountText(bad), "1", String(bad));
  }
});

Deno.test("reaction pills: they sit under the block's left edge, left to right", () => {
  const pills = reactionPills(row(BOTH), HOME, null);
  assertEquals(pills.map((pill) => [pill.emoji, pill.count]), [[THUMBS_UP, 2], [HEART, 1]]);
  const [first, second] = pills;
  assert(first !== undefined && second !== undefined);
  assertEquals(first.box.x, 100);
  assertEquals(first.box.y, 200 + REACTION_ROW_GAP);
  assertEquals(first.box.h, REACTION_PILL_HEIGHT);
  assertEquals(second.box.x, first.box.x + first.box.w + REACTION_PILL_GAP);
  assertEquals(second.box.y, first.box.y);
});

Deno.test("reaction pills: a pill stays the same size at any zoom, and follows the block", () => {
  const near = reactionPills(row(BOTH), { x: 50, y: 20, zoom: 2 }, null);
  const far = reactionPills(row(BOTH), { x: 0, y: 0, zoom: 0.1 }, null);
  assertEquals(near[0]?.box.x, 100);
  assertEquals(near[0]?.box.y, 360 + REACTION_ROW_GAP);
  assertEquals(far[0]?.box.x, 10);
  assertEquals(near[0]?.box.w, far[0]?.box.w);
  assertEquals(near[0]?.box.h, far[0]?.box.h);
});

Deno.test("reaction pills: a row under a fold count sits lower", () => {
  const plain = reactionPills(row(BOTH), HOME, null)[0];
  const lowered = reactionPills(row(BOTH, true), HOME, null)[0];
  assert(plain !== undefined && lowered !== undefined);
  assert(lowered.box.y > plain.box.y);
});

Deno.test("reaction pills: mine marks only the emoji the viewer reacted with", () => {
  assertEquals(reactionPills(row(BOTH), HOME, ANA).map((pill) => pill.mine), [true, false]);
  assertEquals(reactionPills(row(BOTH), HOME, BO).map((pill) => pill.mine), [true, true]);
  assertEquals(reactionPills(row(BOTH), HOME, null).map((pill) => pill.mine), [false, false]);
  const agentAna: Reactor = { kind: "agent", name: "Ana" };
  assertEquals(reactionPills(row(BOTH), HOME, agentAna).map((pill) => pill.mine), [false, false]);
});

Deno.test("reaction pills: a press finds the pill under it, and the last row first", () => {
  const first = reactionPills(row(BOTH), HOME, null)[0];
  assert(first !== undefined);
  const inside = { x: first.box.x + 2, y: first.box.y + 2 };
  assertEquals(reactionPillAt([row(BOTH)], inside, HOME, null)?.emoji, THUMBS_UP);
  const over: ReactionRow = { ...row([{ emoji: HEART, by: [ANA] }]), id: "s2" };
  assertEquals(reactionPillAt([row(BOTH), over], inside, HOME, null)?.id, "s2");
  assertEquals(reactionPillAt([row(BOTH)], { x: 0, y: 0 }, HOME, null), undefined);
  assertEquals(reactionPillAt([], inside, HOME, null), undefined);
});

Deno.test("reaction pills: hostile: no number anywhere draws or finds nothing", () => {
  const bad = [Number.NaN, Infinity, -Infinity];
  for (const value of bad) {
    assertEquals(reactionPills(row(BOTH), { x: value, y: 0, zoom: 1 }, null), []);
    assertEquals(reactionPills(row(BOTH), { x: 0, y: 0, zoom: value }, null), []);
    const rect = { x: value, y: 0, w: 10, h: 10 };
    assertEquals(reactionPills({ ...row(BOTH), rect }, HOME, null), []);
    assertEquals(reactionPillAt([row(BOTH)], { x: value, y: 0 }, HOME, null), undefined);
    assertEquals(reactionPillAt([row(BOTH)], { x: 0, y: value }, HOME, null), undefined);
  }
  assertEquals(reactionPills(row([]), HOME, null), []);
});

Deno.test("reaction pills: a thousand rows find a pill in well under a second", () => {
  const rows = Array.from({ length: 1_000 }, (_, at) => ({
    ...row(BOTH),
    id: `b${at}`,
    rect: { x: at * 300, y: 0, w: 200, h: 100 },
  }));
  const started = performance.now();
  for (let at = 0; at < 100; at++) reactionPillAt(rows, { x: -5, y: -5 }, HOME, ANA);
  assertFasterThan(performance.now() - started, 1_000, "the time limit");
});
