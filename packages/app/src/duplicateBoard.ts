/**
 * @module
 * Duplicating a board (docs/product/app-flows.md, S-BOARD-NEW: "Planning (copy)" beside the
 * original, not opened). The copy is made with the same registered commands a person or an
 * agent uses: `vault.board.create`, then the original's blocks and connectors added with
 * `board.block.add` and `board.connector.add`, frames before what sits in them, in runs that
 * fit one `board.run`.
 */
import type { SceneBlock, SceneConnector } from "@notorious/canvas";
import type { CommandCall } from "./edits.ts";

/**
 * The calls each run of a copy or an import carries: 500, well within the 30,000 one `board.run`
 * holds (MAX_RUN_OPERATIONS in the protocol), so a large copy lands as several short changes on
 * a board no one else is working on yet.
 */
export const CALLS_PER_RUN = 500;

/**
 * The copy's name: "Planning (copy)", or "Planning (copy 2)" and on when that is taken.
 */
export function copyName(name: string, taken: readonly string[]): string {
  const base = `${name} (copy)`;
  if (!taken.includes(base)) return base;
  for (let number = 2;; number++) {
    const next = `${name} (copy ${number})`;
    if (!taken.includes(next)) return next;
  }
}

/**
 * The blocks with every frame before what sits in it, so each parent exists when its child is
 * added. A block whose parent is missing, or that sits in a loop of parents, is added at the top.
 */
export function parentsFirst(blocks: readonly SceneBlock[]): SceneBlock[] {
  const byId = new Map(blocks.map((block) => [block.id, block]));
  const placed = new Set<string>();
  const ordered: SceneBlock[] = [];
  const visit = (block: SceneBlock, path: Set<string>): void => {
    if (placed.has(block.id)) return;
    const parent = block.parent === null ? undefined : byId.get(block.parent);
    const looped = parent !== undefined && path.has(parent.id);
    // A frame is placed before the blocks inside it, unless the parents loop back.
    if (parent !== undefined && !looped) visit(parent, new Set([...path, block.id]));
    placed.add(block.id);
    ordered.push(parent === undefined || looped ? { ...block, parent: null } : block);
  };
  for (const block of blocks) visit(block, new Set([block.id]));
  return ordered;
}

/**
 * The commands that copy `blocks` and `connectors` onto an empty board, keeping their ids.
 */
export function copyCalls(
  blocks: readonly SceneBlock[],
  connectors: readonly SceneConnector[],
): CommandCall[] {
  const added = parentsFirst(blocks).map((block) => ({
    command: "board.block.add",
    input: {
      block: {
        id: block.id,
        kind: block.kind,
        x: block.x,
        y: block.y,
        w: block.w,
        h: block.h,
        title: block.title,
        ...(block.text === "" ? {} : { text: block.text }),
        ...(block.parent === null ? {} : { parent: block.parent }),
        ...(block.collapsed ? { collapsed: true } : {}),
      },
    },
  }));
  // Connectors follow the blocks, and one whose end is not on the board is left behind; a free
  // end (ADR-0089) is on the board wherever it lies.
  const ids = new Set(blocks.map((block) => block.id));
  const joined = connectors
    .filter((connector) =>
      [connector.from, connector.to].every((end) => typeof end !== "string" || ids.has(end))
    )
    .map((connector) => ({
      command: "board.connector.add",
      input: {
        id: connector.id,
        from: connector.from,
        to: connector.to,
        // Its labels whole when it has places for them (ADR-0176), else its one label.
        ...(connector.labels !== undefined
          ? { labels: connector.labels }
          : connector.label === ""
          ? {}
          : { label: connector.label }),
        ...(connector.waypoints === undefined ? {} : { waypoints: connector.waypoints }),
        ...(connector.fromAnchor === undefined || connector.fromAnchor === "auto"
          ? {}
          : { fromAnchor: connector.fromAnchor }),
        ...(connector.toAnchor === undefined || connector.toAnchor === "auto"
          ? {}
          : { toAnchor: connector.toAnchor }),
        // One without a shape runs straight; board.connector.add would make it elbowed.
        style: { shape: "straight", ...connector.style },
      },
    }));
  return [...added, ...joined];
}

/**
 * The calls in runs of at most CALLS_PER_RUN, in order.
 */
export function inRuns(calls: readonly CommandCall[]): CommandCall[][] {
  const runs: CommandCall[][] = [];
  for (let start = 0; start < calls.length; start += CALLS_PER_RUN) {
    runs.push(calls.slice(start, start + CALLS_PER_RUN));
  }
  return runs;
}
