/**
 * @module
 * Pointing a heavy block at its content document (ADR-0404 §2, #1663): `board.block.point` sets a
 * block's `content: { asset }` whole, or takes it away. A pointer is not a capability, so the
 * collaboration server checks every write of one (`pointerGate.ts`): only to an asset the core
 * vouched for in the run, or one a block of the same kind on the board already points at, and only
 * of a type the kind accepts. A refusal never says whether the asset exists.
 *
 * ```mermaid
 * flowchart LR
 *   AGENT["agent: board_block_point"] --> EDIT["board.block.point"]
 *   CORE["the core: create and point in one run"] --> EDIT
 *   EDIT --> GATE{"pointerGate"}
 *   GATE -->|"allowed"| BOARD["content: { asset } on the block"]
 *   GATE -->|"refused"| NOT["not_allowed"]
 * ```
 */
import { type BoardOperation, ITEM_ID_PATTERN } from "@notorious/protocol";
import { CONTENT_ASSET_PATTERN } from "@notorious/protocol/contentPointer";
import type { EditCommand } from "./registry.ts";
import { type Infer, nullable, object, text } from "./schema.ts";

/**
 * The input of `board.block.point`: the block, and the asset it points at, or null to take its
 * pointer away.
 */
export const POINT_INPUT = object({
  id: text({ max: 64, pattern: ITEM_ID_PATTERN, description: "The block to point" }),
  asset: nullable(
    text({
      min: 26,
      max: 26,
      pattern: CONTENT_ASSET_PATTERN,
      description: "The content document's asset, by its id, or null to take the pointer away",
    }),
  ),
});

/**
 * What `board.block.point` reads.
 */
type PointInput = Infer<typeof POINT_INPUT>;

/**
 * The edit that points block `id` at `asset`, or takes its pointer away for null. A run is planned
 * against the board as it was before the run, so the block is not looked for here: a block added
 * by an earlier call of the same run is pointed in the same change, as the core makes a table with
 * its dataset (#1668). The server's check of the edit refuses a block the board does not have with
 * `missing`, and checks the pointer itself.
 */
export function pointEdits(id: string, asset: string | null): BoardOperation[] {
  return [{ action: "point", id, content: asset === null ? null : { asset } }];
}

/**
 * `board.block.point`, MCP `board_block_point`.
 */
export const POINT_COMMAND: EditCommand<PointInput> & { readonly name: "board.block.point" } = {
  kind: "edit",
  name: "board.block.point",
  title: "Point at content",
  description: "Points a block of a kind that shows a content document (a table's dataset) at " +
    "that document's asset, or takes its pointer away with null, as one change and one undo " +
    "step. The pointer is checked: it may name only an asset a block of the same kind on this " +
    "board already points at, or one the app made or checked for this change, of a type the " +
    "kind accepts. Anything else is refused with not_allowed, in words that never say whether " +
    "the asset exists. Refused with missing for a block the board does not have.",
  effect: "write",
  input: POINT_INPUT,
  plan: (input: PointInput): readonly BoardOperation[] => pointEdits(input.id, input.asset),
};

/**
 * The pointer's edit commands, joined to the board's.
 */
export const POINT_COMMANDS = [POINT_COMMAND] as const satisfies readonly EditCommand[];
