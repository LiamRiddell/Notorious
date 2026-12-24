/**
 * @module
 * What a board holds, written down so a step can compare two moments of it: each block by what a
 * person made of it, its words with their bold, links, bullets and ticks, and each line by the blocks
 * it joins. A block pasted back is a new block, with
 * an id and an author of its own, so those are left out. So is where the whole lot lies, and where
 * each block lies among the others is kept unless the step says `anywhere`.
 *
 * ```mermaid
 * flowchart LR
 *   Core["the board as a window is given it: World.boardNow"] --> Contents["contentsOf: a line of text for each block and line"]
 *   Contents --> Compare["difference: what is missing, what is extra"]
 * ```
 */
import type { BoardSnapshotView } from "@notorious/protocol";

/**
 * The part of a board that is compared.
 */
export interface BoardMoment {
  readonly blocks: readonly BoardSnapshotView["blocks"][number][];
  readonly connectors: readonly BoardSnapshotView["connectors"][number][];
}

/**
 * Whether a block's place among the others is part of what is compared.
 */
export type Places = "in place" | "anywhere";

/**
 * What `moment` holds: a line of text for each block and each line, without what is new in a copy.
 */
export function contentsOf(moment: BoardMoment, places: Places = "in place"): string[] {
  const left = Math.min(...moment.blocks.map((block) => block.x));
  const top = Math.min(...moment.blocks.map((block) => block.y));
  // Written to a hundredth, so adding and taking away a paste's offset changes nothing.
  const round = (value: number) => Math.round(value * 100) / 100;
  const names = new Map(
    moment.blocks.map((block) => [block.id, `${block.kind} "${block.title || block.text}"`]),
  );
  // An end on no block is a free end, which has a place of its own and no name.
  const named = (end: unknown) => typeof end === "string" ? names.get(end) ?? "gone" : "free";
  const blocks = moment.blocks.map((block) =>
    `${named(block.id)} ${
      JSON.stringify({
        text: block.text,
        marks: block.marks ?? [],
        lists: block.lines ?? [],
        size: [block.w, block.h],
        at: places === "in place" ? [round(block.x - left), round(block.y - top)] : null,
        inside: block.parent === null ? null : named(block.parent),
        style: block.style,
        picture: block.image?.asset ?? null,
        link: block.href ?? null,
      })
    }`
  );
  const lines = moment.connectors.map((line) =>
    `line from ${named(line.from)} to ${named(line.to)} ${
      JSON.stringify({ label: line.label, style: line.style ?? {} })
    }`
  );
  return [...blocks, ...lines];
}

/**
 * What `wanted` holds that `seen` has not and the other way round, in words, or null when both hold
 * the same, in whatever order.
 */
export function difference(wanted: readonly string[], seen: readonly string[]): string | null {
  const found = [
    ...beyond(wanted, seen).map((each) => `missing: ${each}`),
    ...beyond(seen, wanted).map((each) => `extra: ${each}`),
  ];
  return found.length === 0 ? null : found.join("; ");
}

/**
 * The entries of `these` that `those` has not. One held twice and matched once is there once.
 */
function beyond(these: readonly string[], those: readonly string[]): string[] {
  const unmatched = [...those];
  return these.filter((each) => {
    const at = unmatched.indexOf(each);
    if (at === -1) return true;
    unmatched.splice(at, 1);
    return false;
  });
}
