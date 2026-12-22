/**
 * @module
 * A board's layers read by name (#135, ADR-0134), as the core's own commands read them: a block
 * added with `board.block.add` names its layer by name, read in any case and with any look-alike
 * letter as the layer that has it. The layers a board stores are the core's whether the layers
 * plugin is on or off (ADR-0377); the plugin's commands, which add, change and remove layers, plan
 * in `@notorious/plugin-layers` and read layers through `namedLayer` too.
 *
 * ```mermaid
 * flowchart LR
 *   ADD["board.block.add with a layer name"] --> FIND{"A layer reads as it?"}
 *   FIND -->|"Default"| NONE["No layer on the block"]
 *   FIND -->|"another"| ID["The layer's id"]
 *   FIND -->|"none"| REFUSE["Refused: missing"]
 * ```
 */
import {
  type BlockSpecification,
  DEFAULT_LAYER_ID,
  type Layer,
  layerNamed,
} from "@notorious/protocol";
import { CommandError, type PlanBoard as Board } from "./registry.ts";

/**
 * The layer on `board` named `name`, refused with `missing` when there is none.
 */
export function namedLayer(board: Board, name: string): Layer {
  const layer = layerNamed(board.layers(), name);
  if (layer === undefined) throw new CommandError("missing", `no layer is named ${name}`);
  return layer;
}

/**
 * A new block naming its layer by name, as an add edit carries it: by the layer's id, or with no
 * layer for Default. Refused with `missing` for a name no layer has.
 */
export function onNamedLayer(block: BlockSpecification, board: Board): BlockSpecification {
  if (block.layer === undefined) return block;
  const { layer: name, ...rest } = block;
  const layer = namedLayer(board, name);
  return layer.id === DEFAULT_LAYER_ID ? rest : { ...rest, layer: layer.id };
}
