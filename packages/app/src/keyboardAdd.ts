/**
 * @module
 * Making a block from the keyboard (#1891, sticky.md §12): with a kind's add tool armed (N for the
 * sticky) and nothing selected, Enter places one in the tool's choice at the middle of the view,
 * selected, and says so, as a click with the tool would place it. The same Enter edits a selected
 * block, so the key never does two things.
 *
 * ```mermaid
 * flowchart LR
 *   ENTER["Enter, nothing selected"] --> ARMED{"A kind's add tool armed?"}
 *   ARMED -->|yes| ADD["addBlock at the middle of the view"] --> SAY["'Sticky note added'"]
 *   ARMED -->|no| NOTHING["Nothing"]
 * ```
 */
import type { BoardMessage } from "./boardMessage.ts";
import { type BlockKind, isBlockKind } from "@notorious/model/blocks";
import { viewOf } from "./blocks/registry.ts";
import { translate } from "./language.ts";

/**
 * The parts of the board a keyboard add reads and runs.
 */
export interface KeyboardAddPort {
  readonly tool: string;
  readonly selection: readonly string[];
  readonly connectorSelection: readonly string[];
  addBlock(
    kind: BlockKind,
    at: { readonly x: number; readonly y: number } | undefined,
    variant: string | undefined,
  ): void;
  say(message: BoardMessage): void;
}

/**
 * The kind whose add tool is armed, or undefined when the tool in use adds no block (Select, the
 * hand, the pen) or names no kind this build draws.
 */
export function armedKind(tool: string): BlockKind | undefined {
  if (!isBlockKind(tool)) return undefined;
  return viewOf(tool)?.tool === undefined ? undefined : tool;
}

/**
 * Whether Enter would make a block now: a kind's add tool is armed and nothing is selected.
 */
export function keyboardAdds(port: Omit<KeyboardAddPort, "addBlock" | "say">): boolean {
  return port.selection.length === 0 && port.connectorSelection.length === 0 &&
    armedKind(port.tool) !== undefined;
}

/**
 * Places a block of the armed kind at the middle of the view in its tool's choice and says what
 * was added; false, doing nothing, when Enter would not make one.
 */
export function addFromKeyboard(port: KeyboardAddPort): boolean {
  const kind = keyboardAdds(port) ? armedKind(port.tool) : undefined;
  if (kind === undefined) return false;
  port.addBlock(kind, undefined, undefined);
  const name = viewOf(kind)?.tool?.label ?? kind;
  port.say(translate("keys.keyboardAdded", { name }));
  return true;
}
