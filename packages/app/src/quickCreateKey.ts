/**
 * @module
 * Alt+Shift and an arrow make the next block as a press on the block's connection dot does
 * (#1726, ADR-0428): `board.block.add_connected` for a block and a side with no other option goes
 * through the board's own quick create, so the new block is selected as a dot's press leaves it;
 * anything else, and a port with no quick create, runs as the plain edit.
 */
import { CONNECTOR_SIDES, type ConnectorSide } from "@notorious/model/blocks";
import { ownField } from "@notorious/validation";
import type { BoardPort } from "./pageCommands/pageCommandTypes.ts";

/**
 * Whether `value` is one of a block's four sides.
 */
function isSide(value: unknown): value is ConnectorSide {
  return CONNECTOR_SIDES.some((side) => side === value);
}

/**
 * Runs `command` through the port's quick create when it is `board.block.add_connected` for a
 * block and a side alone; false for anything else, which runs as the plain edit.
 */
export function quickCreated(command: string, input: unknown, port: BoardPort): boolean {
  if (command !== "board.block.add_connected" || port.quickCreate === undefined) return false;
  const id = ownField(input, "id");
  const side = ownField(input, "side");
  const plain = ownField(input, "connect") === undefined && ownField(input, "line") === undefined;
  if (!plain || typeof id !== "string" || !isSide(side)) return false;
  port.quickCreate(id, side);
  return true;
}
