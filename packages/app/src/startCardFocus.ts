/**
 * @module
 * When the start card of an empty board may take the keyboard after a new board's name was typed
 * (#2053): only when nothing has it. The kit's prompt box takes the keyboard as it mounts, so the
 * card that was drawn without it (the name was being typed) takes it once, when `autoFocus` turns
 * on after having been off. The keyboard is nothing's when the page's body has it, or no element:
 * a rename field that ended, a dialog that closed. It is never taken from an element the person has
 * it on, whatever that is: the name's own field still, the find bar, a dialog or menu, the board's
 * stop, a toolbar. This rule is the one place that is decided.
 */

/**
 * Whether the start card may take the keyboard now: `active` is the page's focused element and
 * `body` its body. True for no element and for the body; false for anything else, and for a value
 * that is neither (never a reason to take it).
 */
export function keyboardIsFree(active: unknown, body: unknown): boolean {
  return active === null || active === undefined || (active === body && body !== undefined);
}

/**
 * Whether the card takes the keyboard on this render: `autoFocus` turned on after having been off,
 * and the keyboard is free.
 */
export function takesKeyboard(
  before: boolean,
  autoFocus: boolean,
  active: unknown,
  body: unknown,
): boolean {
  return autoFocus && !before && keyboardIsFree(active, body);
}

/**
 * What the start card remembers about a board's blocks: which board, and whether it has had any
 * since the board was opened.
 */
export interface BlocksSeen {
  readonly board: string;
  readonly had: boolean;
}

/**
 * The memory after a draw of `board` with `blocks` blocks: a different board starts again, and
 * once a board has had a block it keeps the memory, so a card that comes back because an undo or a
 * delete emptied the board is known to be that and not a board opened empty. A count that is not
 * a positive number is no block.
 */
export function blocksSeenAfter(previous: BlocksSeen, board: string, blocks: number): BlocksSeen {
  const had = previous.board === board && previous.had;
  return { board, had: had || (Number.isFinite(blocks) && blocks > 0) };
}
