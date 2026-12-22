/**
 * @module
 * The keyboard route of a drag from the rail (#1739, design specification 4.22): Enter or Space on
 * a tool that adds a block, or on one of its flyout's choices, adds the block at the middle of the
 * visible board by the same `app.board.add` a drop runs, with no point, which that command reads
 * as the middle of the view. The rail knows which button was pressed and the board's own add
 * knows the view, so this module only decides which call a press makes: none for a tool that adds
 * no block (Select, the line tool, the pen), which keeps arming as it did. Only Enter adds: a click
 * with no pointer that no Enter key made (Space, a screen reader's press, a script) arms the tool
 * as it always did, so `RailKeyboard` remembers the Enter that a click follows.
 *
 * ```mermaid
 * flowchart LR
 *   KEY["Enter on a rail button or a flyout choice"] --> KIND{"adds a block?"}
 *   KIND -->|"no"| ARM["the tool arms, as before"]
 *   KIND -->|"yes"| CALL["app.board.add { kind, variant } with no point"]
 *   CALL --> MIDDLE["the board adds it at the middle of the view, selected"]
 * ```
 */
import { slotKind } from "./railDrag.ts";
import type { PageCall, RailSlot } from "./toolSlots.ts";

/**
 * How long, in milliseconds, a click with no pointer may follow the Enter that made it. The browser
 * sends the click with the key, so it is a few milliseconds; a second leaves room for a busy frame.
 */
export const ENTER_CLICK_WINDOW = 1000;

/**
 * What the last keyboard press on the rail was: whether the click being handled came from the
 * keyboard (it carries no pointer), whether an Enter made it, and when the last Enter was pressed.
 */
export interface RailKeyboard {
  pressed: boolean;
  add: boolean;
  enterAt: number;
}

/**
 * A rail keyboard that has seen nothing.
 */
export function newRailKeyboard(): RailKeyboard {
  return { pressed: false, add: false, enterAt: Number.NEGATIVE_INFINITY };
}

/**
 * Notes a key pressed on the rail at `now`: an Enter that is not the repeat of a held one starts the
 * window in which the click it makes adds a block; any other key ends it.
 */
export function noteRailKey(
  keyboard: RailKeyboard,
  key: string,
  repeat: boolean,
  now: number,
): void {
  if (key === "Enter" && !repeat) keyboard.enterAt = now;
  else if (key !== "Enter") keyboard.enterAt = Number.NEGATIVE_INFINITY;
}

/**
 * Notes a click on the rail at `now`, whose `detail` is 0 when no pointer made it: it is the
 * keyboard's, and an Enter's when one was pressed within `ENTER_CLICK_WINDOW`. The Enter is used up
 * by the click.
 */
export function noteRailClick(keyboard: RailKeyboard, detail: number, now: number): void {
  keyboard.pressed = detail === 0;
  const since = now - keyboard.enterAt;
  keyboard.add = keyboard.pressed && Number.isFinite(since) && since >= 0 &&
    since <= ENTER_CLICK_WINDOW;
  keyboard.enterAt = Number.NEGATIVE_INFINITY;
}

/**
 * The call that Enter on slot `slot` makes, or null for a slot that adds no block. `choice`
 * is the flyout choice pressed, or, for the slot's own button, the choice the slot keeps (none
 * when it keeps none). A choice the slot does not offer, or one that picks another tool, is left
 * out, so the block is added in the slot's own choice.
 */
export function keyboardAddCall(
  slot: RailSlot | undefined,
  choice: string | null | undefined,
): PageCall | null {
  const kind = slotKind(slot);
  if (slot === undefined || kind === null) return null;
  const offered = choice !== null && choice !== undefined &&
    slot.variants.some((variant) => variant.id === choice && variant.tool === undefined);
  return {
    command: "app.board.add",
    input: offered ? { kind, variant: choice } : { kind },
  };
}

/**
 * The choice slot `id` keeps from its flyout, or null when it keeps none. A slot id named like a
 * prototype word keeps none.
 */
export function keptChoice(
  chosen: Readonly<Record<string, string>>,
  id: string,
): string | null {
  return Object.hasOwn(chosen, id) ? chosen[id] ?? null : null;
}
