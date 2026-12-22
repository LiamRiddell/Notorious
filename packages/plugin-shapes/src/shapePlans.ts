/**
 * @module
 * How `board.shape.switch` plans against a board (#114): each shape named takes the outline asked
 * for as one `style` edit that sets `shape` alone, so its text, size, place, parent, connectors
 * and every other style field stay as they are, a field the new outline does not draw (a round
 * rectangle's corners on an oval) included, and switching back draws it again. A shape already of
 * that outline is left out, so a switch that changes nothing has no seq. Refused whole with
 * `missing` for a block that is not there and `bad_block` for one that is not a shape; a shape
 * locked in place, or held by someone else, is refused by the board, by name.
 *
 * ```mermaid
 * flowchart LR
 *   IDS["ids, shape"] --> CHECK{"Each a shape?"}
 *   CHECK -->|"no"| REFUSE["Refused: missing or bad_block"]
 *   CHECK -->|"yes"| SAME{"Already that outline?"}
 *   SAME -->|"yes"| SKIP["Left out"]
 *   SAME -->|"no"| STYLE["style: { shape } alone"]
 * ```
 */
// The page imports the commands, so values come from the CRDT-free entry points.
import { CommandError, type PlanBoard } from "@notorious/commands";
import { blockDefinition } from "@notorious/model/blocks";
import type { BoardOperation, ShapeType } from "@notorious/protocol";
import { DEFAULT_SHAPE, SHAPE } from "./shapeDefinition.ts";

/**
 * What the plan reads of a block: its kind and the outline its style stores, if any.
 */
export interface SwitchedBlock {
  readonly kind: string;
  readonly storedShape: unknown;
}

/**
 * The board as the plan reads it: each block's kind and stored outline, or undefined for none.
 */
export interface SwitchSource {
  blockOf(id: string): SwitchedBlock | undefined;
}

/**
 * Whether a shape storing `stored` is already drawn as `shape`: the same name, or none stored and
 * a rectangle asked for. An outline from a newer build is not a rectangle here, so switching it to
 * a rectangle writes one.
 */
function alreadyIs(stored: unknown, shape: ShapeType): boolean {
  return stored === shape || (stored === undefined && shape === DEFAULT_SHAPE);
}

/**
 * The edits that switch `ids` to `shape`, one frozen patch shared by every block.
 */
export function planShapeSwitch(
  source: SwitchSource,
  ids: readonly string[],
  shape: ShapeType,
): BoardOperation[] {
  const style = Object.freeze({ shape });
  const edits: BoardOperation[] = [];
  for (const id of ids) {
    const block = source.blockOf(id);
    if (block === undefined) throw new CommandError("missing", `ids: no block ${id}`);
    if (block.kind !== SHAPE.kind) {
      const noun = blockDefinition(block.kind)?.noun.indefinite ?? "this block";
      throw new CommandError("bad_block", `ids: block ${id} is ${noun}, not a shape`);
    }
    if (!alreadyIs(block.storedShape, shape)) edits.push({ action: "style", id, style });
  }
  return edits;
}

/**
 * The board as a switch reads it.
 */
export function boardSwitchSource(board: PlanBoard): SwitchSource {
  return {
    blockOf: (id) => {
      const block = board.block(id);
      if (block === undefined) return undefined;
      const stored = Object.hasOwn(block.style, "shape") ? block.style.shape : undefined;
      return { kind: block.kind, storedShape: stored };
    },
  };
}
