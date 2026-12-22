/**
 * @module
 * Joining blocks brought close on the stories' in-memory board (#508, ADR-0249):
 * `board.block.connect_near` plans its connectors with the connectors plugin's own planner
 * (packages/plugin-connectors/src/proximityPlans.ts), each block to its nearest neighbor within
 * the gap, and the draft draws each one as `board.block.connect_near` adds it. The planner refuses a frame,
 * a block that is not there and too many blocks whole, which the draft answers with why.
 */
import type { SceneBlock, SceneConnector } from "@notorious/canvas";
import { CommandError } from "@notorious/commands";
import { planConnectNear } from "@notorious/plugin-connectors/commands";

/**
 * The parts of the stories' board draft joining blocks reads and writes.
 */
export interface NearDraft {
  readonly blocks: Map<string, SceneBlock>;
  readonly connectors: Map<string, SceneConnector>;
}

/**
 * Draws one planned connector in the draft, as `board.connector.add` does, answering why not.
 */
export type DrawConnector = (input: Readonly<Record<string, unknown>>) => string | undefined;

/**
 * The ids `board.block.connect_near` names: a list of text, or nothing when it is not one.
 */
function namedIds(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const ids: string[] = [];
  for (const id of value) {
    if (typeof id !== "string") return undefined;
    ids.push(id);
  }
  return ids;
}

/**
 * Joins each block of `input.ids` to the nearest block within `input.distance` (40 when left
 * out), each join drawn with `draw`; answers why when the planner or a join refuses.
 */
export function connectNearInDraft(
  draft: NearDraft,
  input: Readonly<Record<string, unknown>>,
  draw: DrawConnector,
): string | undefined {
  const ids = namedIds(input["ids"]);
  const distance = input["distance"];
  if (ids === undefined) return "not a list of blocks";
  if (distance !== undefined && typeof distance !== "number") return "not a distance";
  let planned;
  try {
    planned = planConnectNear({
      block: (id) => draft.blocks.get(id),
      blocks: () => draft.blocks.values(),
      joins: () => draft.connectors.values(),
      hasConnector: (id) => draft.connectors.has(id),
    }, distance === undefined ? { ids } : { ids, distance });
  } catch (error) {
    // The planner refuses with a CommandError, which is the answer; anything else is passed on.
    if (!(error instanceof CommandError)) throw error;
    return error.message;
  }
  for (const operation of planned) {
    if (operation.action !== "connect") continue;
    const { id, from, to, fromAnchor, toAnchor } = operation;
    const refusal = draw({ id, from, to, fromAnchor, toAnchor, style: { shape: "straight" } });
    if (refusal !== undefined) return refusal;
  }
  return undefined;
}
