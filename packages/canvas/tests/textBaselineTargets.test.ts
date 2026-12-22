/**
 * @module
 * The cost of baseline snapping among 10,000 text blocks (#1877, ADR-0468, E5): the targets are
 * built once when a drag starts, from the 10,000 blocks on screen, and each pointer move after it
 * costs a search, so a drag never costs a frame more than the board's own draw. Read without a
 * canvas, the face's ascent is the fallback, which is the cost that matters: one layout for a block
 * of several lines, none for a line of one.
 */
import { assert, assertEquals } from "@std/assert";
import { loadScale, median } from "#test-kit";
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { snapMove } from "../src/snapping.ts";
import { type SnapSource, snapTargetsOf } from "../src/textBaselines.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";

/**
 * The most a drag's start may cost among 10,000 text blocks, in milliseconds: about three frames.
 */
const START_BUDGET_MS = 50;

/**
 * The most one pointer move may cost, 95th percentile, in milliseconds: a quarter of a frame.
 */
const MOVE_BUDGET_MS = 4;

/**
 * A board of `count` text blocks in a grid, each `lines` lines of words when `fixed`, and the
 * source the snap targets read it through.
 */
function textBoard(count: number, lines: number, fixed: boolean): SnapSource & { ids: string[] } {
  const blocks = new Map<string, SceneBlock>();
  // A grid of blocks 100 across, each with its own words, wrapped at its width when fixed.
  for (let index = 0; index < count; index++) {
    const id = `t${index}`;
    blocks.set(id, {
      id,
      kind: "textBlock",
      x: (index % 100) * 320,
      y: Math.floor(index / 100) * 160,
      w: 300,
      h: 140,
      title: "",
      text: Array.from({ length: lines }, (_, line) => `line ${line} of block ${index}`).join("\n"),
      parent: null,
      collapsed: false,
      style: fixed ? Object.freeze({ widthMode: "fixed" }) : NO_STYLE,
      z: "",
      locked: false,
      lockedBy: null,
    });
  }
  return {
    ids: [...blocks.keys()],
    rect: (id) => {
      const block = blocks.get(id);
      return block === undefined ? undefined : { x: block.x, y: block.y, w: block.w, h: block.h };
    },
    rotation: () => 0,
    block: (id) => blocks.get(id),
    theme: FALLBACK_THEME,
  };
}

/**
 * The 95th percentile of `samples`.
 */
function p95(samples: readonly number[]): number {
  const sorted = samples.toSorted((left, right) => left - right);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
}

Deno.test("baseline cost: a drag among 10,000 one-line text blocks starts inside the budget and moves cheaply", () => {
  // Ten thousand one-line blocks in a grid, dragged one at a time through the targets.
  const board = textBoard(10_000, 1, false);
  // The median of five starts against a limit that grows with the machine's load (#2986): one
  // stalled start never decides it, and the hard budget is held by the solo benchmark.
  const starts: number[] = [];
  let targets = snapTargetsOf(board.ids, new Set(["t0"]), board);
  for (let run = 0; run < 5; run++) {
    const started = performance.now();
    targets = snapTargetsOf(board.ids, new Set(["t0"]), board);
    starts.push(performance.now() - started);
  }
  const start = median(starts);
  assertEquals(targets.baselines.size, 9_999);
  assert(start < START_BUDGET_MS * loadScale(), `the start took ${start.toFixed(1)} ms`);
  const moves: number[] = [];
  for (let step = 0; step < 300; step++) {
    const at = performance.now();
    snapMove(targets, { x: 0, y: 0, w: 300, h: 140 }, step * 11, step * 7, 6, 22);
    moves.push(performance.now() - at);
  }
  assert(
    p95(moves) < MOVE_BUDGET_MS * loadScale(),
    `a move took ${p95(moves).toFixed(2)} ms at the 95th percentile`,
  );
});

Deno.test("baseline cost: ten thousand wrapped text blocks of three lines start inside twice the budget", () => {
  const board = textBoard(10_000, 3, true);
  const starts: number[] = [];
  let targets = snapTargetsOf(board.ids, new Set(), board);
  for (let run = 0; run < 5; run++) {
    const started = performance.now();
    targets = snapTargetsOf(board.ids, new Set(), board);
    starts.push(performance.now() - started);
  }
  const start = median(starts);
  // A first and a last baseline each.
  assertEquals(targets.baselines.size, 20_000);
  assert(start < START_BUDGET_MS * 2 * loadScale(), `the start took ${start.toFixed(1)} ms`);
});
