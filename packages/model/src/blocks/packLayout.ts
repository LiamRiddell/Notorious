/**
 * @module
 * Packing blocks of mixed sizes tightly (#1266, the addendum to ADR-0130): largest first, each
 * as high up as it fits and then as far left, inside a width chosen so the whole comes out near a
 * square, `ITEM_GAP` between neighbors and no two blocks overlapping. It reads no connectors.
 *
 * - **Order**: the largest block by area first, a taller one first at the same area, then the
 *   order the blocks were given.
 * - **Width**: the packing is tried at a few widths from the square root of the area every block
 *   takes with its gap (`PACK_WIDTHS`), never narrower than the widest block, and the one whose
 *   box has the shortest longest side is kept: the nearest a square, and the tightest of those.
 *   One width alone would stack three equal blocks in a column, just short of two across.
 * - **Skyline**: the packing keeps the bottom edge of what is placed so far, left to right, as
 *   runs of one height. Each block goes where it sits highest up on the skyline, the leftmost
 *   of those, and its run replaces what it covers. A block takes its own size and a gap to its right and
 *   below, so neighbors are always `ITEM_GAP` apart or more. The skyline holds about one run a
 *   block across, so 10,000 blocks cost about a hundred steps each.
 * - **Place**: the packing starts at the top left corner of the box around the blocks.
 *
 * ```mermaid
 * flowchart LR
 *   N["blocks"] --> O["largest first"]
 *   N --> W["a few widths near a square"]
 *   O --> S["each highest up on the skyline, then leftmost"]
 *   W --> S
 *   S --> K["keep the box with the shortest longest side"]
 *   K --> P["move to the old box's top left"]
 * ```
 */
import { ITEM_GAP, type LayoutNode, type LayoutPlace, least, most } from "./flowLayout.ts";

/**
 * The widths a packing is tried at, as times the square root of the area the blocks take with
 * their gaps: three runs, each about a hundred steps a block.
 */
export const PACK_WIDTHS = Object.freeze([1, 1.2, 1.4] as const);

/**
 * The bottom edge of the blocks packed so far, as runs left to right: each run's start, width and
 * height (how far down it reaches). The runs cover the packing's whole width with no gaps.
 */
interface Skyline {
  readonly starts: number[];
  readonly widths: number[];
  readonly heights: number[];
}

/**
 * Where a block `width` wide sits highest up on `skyline` within `limit`: the run it starts on
 * and how far down it sits, the leftmost of the highest. A block fits wherever its start and width
 * stay within the limit, so the first run always fits a block no wider than the limit.
 */
function lowestFit(
  skyline: Skyline,
  width: number,
  limit: number,
): { readonly run: number; readonly top: number } {
  let best = { run: 0, top: Number.POSITIVE_INFINITY };
  const { starts, heights } = skyline;
  for (let run = 0; run < starts.length; run++) {
    const start = starts[run] ?? 0;
    // Runs start further right each time, so once one is too far right every later one is.
    if (run > 0 && start + width > limit) break;
    const end = start + width;
    let top = 0;
    for (let under = run; under < starts.length && (starts[under] ?? end) < end; under++) {
      top = Math.max(top, heights[under] ?? 0);
      if (top >= best.top) break;
    }
    if (top < best.top) best = { run, top };
  }
  return best;
}

/**
 * Lays a block `width` wide down to `bottom` on `skyline` from the start of run `run`: the runs
 * it covers whole go, one it covers in part keeps the rest, and a neighbor of the same height
 * joins it.
 */
function layOnto(skyline: Skyline, run: number, width: number, bottom: number): void {
  const { starts, widths, heights } = skyline;
  const start = starts[run] ?? 0;
  const end = start + width;
  let covered = run;
  while (covered < starts.length && (starts[covered] ?? end) + (widths[covered] ?? 0) <= end) {
    covered++;
  }
  const after = covered < starts.length ? (starts[covered] ?? end) : end;
  if (covered < starts.length && after < end) {
    widths[covered] = after + (widths[covered] ?? 0) - end;
    starts[covered] = end;
  }
  starts.splice(run, covered - run, start);
  widths.splice(run, covered - run, width);
  heights.splice(run, covered - run, bottom);
  // Runs of one height side by side are one run, which keeps the skyline short.
  if (run + 1 < starts.length && heights[run + 1] === bottom) {
    widths[run] = (widths[run] ?? 0) + (widths[run + 1] ?? 0);
    starts.splice(run + 1, 1);
    widths.splice(run + 1, 1);
    heights.splice(run + 1, 1);
  }
  if (run > 0 && heights[run - 1] === bottom) {
    widths[run - 1] = (widths[run - 1] ?? 0) + (widths[run] ?? 0);
    starts.splice(run, 1);
    widths.splice(run, 1);
    heights.splice(run, 1);
  }
}

/**
 * The indices of `nodes`, largest by area first, a taller one first at the same area, then in
 * the order given.
 */
function largestFirst(nodes: readonly LayoutNode[]): number[] {
  const area = (at: number) => (nodes[at]?.w ?? 0) * (nodes[at]?.h ?? 0);
  return nodes.map((_, at) => at).sort((one, other) =>
    area(other) - area(one) || (nodes[other]?.h ?? 0) - (nodes[one]?.h ?? 0)
  );
}

/**
 * One packing of the blocks in `order` within `limit`: each block's top left corner from the
 * packing's own, by index of `nodes`, and the longest side of the box the blocks take.
 */
function packWithin(nodes: readonly LayoutNode[], order: readonly number[], limit: number) {
  const skyline: Skyline = { starts: [0], widths: [limit], heights: [0] };
  const xs = new Float64Array(nodes.length);
  const ys = new Float64Array(nodes.length);
  let right = 0;
  let bottom = 0;
  for (const at of order) {
    const node = nodes[at];
    if (node === undefined) continue;
    const width = node.w + ITEM_GAP;
    const fit = lowestFit(skyline, width, limit);
    xs[at] = skyline.starts[fit.run] ?? 0;
    ys[at] = fit.top;
    right = Math.max(right, (xs[at] ?? 0) + node.w);
    bottom = Math.max(bottom, fit.top + node.h);
    layOnto(skyline, fit.run, width, fit.top + node.h + ITEM_GAP);
  }
  return { xs, ys, side: Math.max(right, bottom) };
}

/**
 * Where each block goes when `nodes` are packed tightly: largest first, each where it sits
 * highest and then furthest left, at the width of `PACK_WIDTHS` whose box comes out nearest a
 * square, `ITEM_GAP` between neighbors, no two overlapping, starting at the top left corner of
 * the box around the blocks. The places come in the order of `nodes`.
 */
export function layOutPack(nodes: readonly LayoutNode[]): LayoutPlace[] {
  if (nodes.length === 0) return [];
  const area = nodes.reduce((sum, node) => sum + (node.w + ITEM_GAP) * (node.h + ITEM_GAP), 0);
  const widest = most(nodes.map((node) => node.w + ITEM_GAP));
  const order = largestFirst(nodes);
  let best: ReturnType<typeof packWithin> | undefined;
  for (const times of PACK_WIDTHS) {
    const packed = packWithin(nodes, order, Math.max(widest, Math.sqrt(area) * times));
    if (best === undefined || packed.side < best.side) best = packed;
  }
  const left = least(nodes.map((node) => node.x));
  const top = least(nodes.map((node) => node.y));
  return nodes.map((node, at) => ({
    id: node.id,
    x: left + (best?.xs[at] ?? 0),
    y: top + (best?.ys[at] ?? 0),
  }));
}
