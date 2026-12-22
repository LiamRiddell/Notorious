/**
 * @module
 * The fake board's `board.block.align`, `board.block.distribute` and `board.block.tidy` (#89)
 * and `board.block.layout` (#551) and `board.block.separate` (#554): the arranging plugin's own
 * plans (`@notorious/plugin-arranging`) over the draft's blocks and connectors, each move applied
 * in turn. A refusal is answered with its code, never thrown.
 */
import type { SceneBlock } from "@notorious/canvas";
import { CommandError } from "@notorious/commands";
import {
  ALIGN_EDGES,
  DISTRIBUTE_AXES,
  planAlign,
  planDistribute,
  planTidy,
} from "../../packages/plugin-arranging/src/alignPlans.ts";
import {
  LAYOUT_DIRECTIONS,
  LAYOUT_ENGINES,
  type LayoutSource,
  planLayout,
  planSeparate,
} from "../../packages/plugin-arranging/src/layoutPlans.ts";
import type { BoardOperation, ConnectorTarget } from "@notorious/protocol";
import type { FrameDraft } from "./fakeFrames.ts";

/**
 * A draft as a layout reads it: its blocks, and its connectors when it has any.
 */
export interface LayoutDraft extends FrameDraft {
  readonly connectors?: ReadonlyMap<
    string,
    { readonly from: ConnectorTarget; readonly to: ConnectorTarget }
  >;
}

/**
 * The layout commands the fake board plans.
 */
const LAYOUT_COMMANDS: ReadonlySet<string> = new Set([
  "board.block.align",
  "board.block.distribute",
  "board.block.tidy",
  "board.block.layout",
  "board.block.separate",
]);

/**
 * The draft as the plans read it: its blocks and each one's children.
 */
function draftSource(draft: LayoutDraft): LayoutSource {
  return {
    block: (id) => draft.blocks.get(id),
    childrenOf: (id) =>
      [...draft.blocks.values()].flatMap((block: SceneBlock) =>
        block.parent === id ? [block.id] : []
      ),
    // Every connector whose blocks are all among `ids`, as the board's index answers it.
    connectorsAmong: (ids) =>
      [...(draft.connectors?.values() ?? [])].filter((connector) =>
        [connector.from, connector.to].every((end) => typeof end !== "string" || ids.has(end))
      ),
  };
}

/**
 * The plan for one layout command, or why it is refused, or null for another command.
 */
function planFor(
  command: string,
  input: Readonly<Record<string, unknown>>,
  source: LayoutSource,
): readonly BoardOperation[] | string | null {
  const ids = input["ids"];
  if (!LAYOUT_COMMANDS.has(command)) return null;
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) {
    return "not ids";
  }
  if (command === "board.block.layout") {
    return planLayoutInput(ids, input, source);
  }
  if (command === "board.block.separate") return planSeparate(ids, source);
  const edge = ALIGN_EDGES.find((each) => each === input["edge"]);
  const axis = DISTRIBUTE_AXES.find((each) => each === input["axis"]);
  const columns = input["columns"];
  if (command === "board.block.align") {
    return edge === undefined ? "not an edge" : planAlign(ids, edge, source);
  }
  if (command === "board.block.distribute") {
    return axis === undefined ? "not an axis" : planDistribute(ids, axis, source);
  }
  return planTidy(
    ids,
    typeof columns === "number" ? columns : undefined,
    source,
  );
}

/**
 * The plan for `board.block.layout`, or why it is refused: a direction or an engine given that
 * is none of the command's, as its schema refuses them.
 */
function planLayoutInput(
  ids: readonly string[],
  input: Readonly<Record<string, unknown>>,
  source: LayoutSource,
): readonly BoardOperation[] | string {
  const direction = LAYOUT_DIRECTIONS.find((each) => each === input["direction"]);
  const engine = LAYOUT_ENGINES.find((each) => each === input["engine"]);
  if (input["direction"] !== undefined && direction === undefined) {
    return "not a direction";
  }
  if (input["engine"] !== undefined && engine === undefined) {
    return "not an engine";
  }
  const columns = input["columns"];
  const choice = {
    ...(direction === undefined ? {} : { direction }),
    ...(engine === undefined ? {} : { engine }),
    ...(typeof columns === "number" ? { columns } : {}),
  };
  return planLayout(ids, choice, source);
}

/**
 * Runs one layout command on the draft: undefined when applied, why not when refused, or null
 * for a command that is not one.
 */
export function layoutInDraft(
  draft: LayoutDraft,
  command: string,
  input: Readonly<Record<string, unknown>>,
): string | undefined | null {
  let plan;
  try {
    plan = planFor(command, input, draftSource(draft));
  } catch (error) {
    if (error instanceof CommandError) return error.code;
    throw error;
  }
  if (plan === null || typeof plan === "string") return plan;
  // Each move as the board applies it.
  for (const operation of plan) {
    if (operation.action !== "move") return "not a move";
    const block = draft.blocks.get(operation.id);
    if (block === undefined) return "no such block";
    draft.blocks.set(block.id, { ...block, x: operation.x, y: operation.y });
    draft.changedBlocks.add(block.id);
  }
  return undefined;
}
