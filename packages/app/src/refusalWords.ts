/**
 * @module
 * The words for a refusal a board made, as the board screen says it.
 */
import type { Refusal } from "./editing/keptSend.ts";
import { currentPlatform } from "./keyboard/keyPress.ts";
import { lockedRefusalText } from "./lockSelection.ts";
import { goneRefusal, refusalMessage } from "./refusalMessages.ts";

/**
 * The words for a refusal the board made, in the language shown: a lock put on a block is said in
 * the person's words with the key that unlocks it.
 */
export function refusalWords(outcome: Refusal): string {
  return outcome.code === "locked_block"
    ? lockedRefusalText(outcome.message, currentPlatform())
    : refusalMessage(outcome.code, outcome.message);
}

/**
 * What a scene answers for naming a gone block: the kind of a block it draws and whether it draws
 * a line.
 */
export interface DrawnLookup {
  block(id: string): { readonly kind: string } | undefined;
  connector(id: string): unknown;
}

/**
 * The words for a refusal of the person's write: one made because a block or line is gone names
 * it by its kind when `scene` still draws it ("This group is no longer on the board", #1863);
 * anything else as `refusalWords` says it.
 */
export function refusedWriteWords(outcome: Refusal, scene: DrawnLookup | null): string {
  const named = outcome.code !== "missing" || scene === null ? null : goneRefusal(
    outcome.message,
    (id) => scene.block(id)?.kind,
    (id) => scene.connector(id) !== undefined,
  );
  return named ?? refusalWords(outcome);
}
