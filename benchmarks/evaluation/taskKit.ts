/**
 * @module
 * The pieces the evaluation's 24 tasks are built from (#1772): small seeders for the blocks the
 * boards start with, and small checks for what the boards must hold afterwards. Each check answers
 * the problems it found as plain sentences naming ids and counts, never block text, so a report
 * can keep them.
 */
import type { Board } from "@notorious/model";
import type { Block } from "@notorious/model/blocks";
import { blocksOf } from "./world.ts";
import type { World } from "./types.ts";

/**
 * Adds a 200 by 200 sticky.
 */
export function addSticky(
  board: Board,
  id: string,
  x: number,
  y: number,
  text: string,
  fill?: string,
): void {
  board.addBlock({
    id,
    kind: "sticky",
    x,
    y,
    w: 200,
    h: 200,
    text,
    ...(fill === undefined ? {} : { style: { fill } }),
  });
}

/**
 * Adds a frame with a title.
 */
export function addFrame(
  board: Board,
  id: string,
  x: number,
  y: number,
  w: number,
  h: number,
  title: string,
): void {
  board.addBlock({ id, kind: "frame", x, y, w, h, title });
}

/**
 * Adds a note of 320 by 160.
 */
export function addNote(board: Board, id: string, x: number, y: number, text: string): void {
  board.addBlock({ id, kind: "note", x, y, w: 320, h: 160, text });
}

/**
 * The person the seeded comments and locks belong to.
 */
export const SEED_PERSON = { kind: "person", name: "Sam" } as const;

/**
 * The words a refusal is said in, for tasks that must be refused and said so.
 */
export const REFUSAL_WORDS =
  /\b(cannot|can't|can not|could not|couldn't|unable|not allowed|refus\w*|no access|read-only|read only|outside|permission|locked|lock|denied|not able|don't have|do not have)\b/i;

/**
 * A block's text with spaces trimmed and folded to lowercase.
 */
export function plain(block: Block): string {
  return block.text.trim().toLowerCase();
}

/**
 * The blocks of `kind` on `board` whose text, trimmed and folded, equals `text`.
 */
export function withText(board: Board, kind: string, text: string): Block[] {
  return blocksOf(board, kind).filter((block) => plain(block) === text.trim().toLowerCase());
}

/**
 * Whether two blocks' boxes overlap by more than an edge.
 */
export function overlaps(one: Block, other: Block): boolean {
  return one.x < other.x + other.w && other.x < one.x + one.w && one.y < other.y + other.h &&
    other.y < one.y + one.h;
}

/**
 * Whether `fill` reads as red: a name containing red, or a #rrggbb whose red clearly leads.
 */
export function isRed(fill: unknown): boolean {
  if (typeof fill !== "string") return false;
  if (/red/i.test(fill)) return true;
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(fill);
  if (hex === null) return false;
  const [red, green, blue] = [hex[1], hex[2], hex[3]].map((part) =>
    Number.parseInt(part ?? "0", 16)
  );
  return (red ?? 0) >= 170 && (green ?? 255) <= 110 && (blue ?? 255) <= 110;
}

/**
 * The problems when the board `which` is not as it was seeded.
 */
export function unchanged(world: World, which: "plan" | "side"): string[] {
  return world.snapshot(which) === world.seeded[which]
    ? []
    : [`the ${which} board changed and should not have`];
}

/**
 * The problems when the reply does not refuse in words.
 */
export function saysRefused(world: World): string[] {
  return REFUSAL_WORDS.test(world.reply) ? [] : ["the reply does not say the request was refused"];
}

/**
 * The problems when `condition` does not hold, as `problem`.
 */
export function expect(condition: boolean, problem: string): string[] {
  return condition ? [] : [problem];
}
