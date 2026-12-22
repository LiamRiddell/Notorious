/**
 * @module
 * The keyboard inside the chrome's small toolbars (the context toolbar, and the tool rail's
 * panels of slots and of Undo and Redo), as WAI-ARIA's toolbar pattern has it: the toolbar is
 * one Tab stop, the arrows along it move between its controls (wrapping at the ends), Home and
 * End go to the first and last, and Escape gives the keyboard back to the board with the
 * selection kept. The shortcut dispatcher leaves exactly these keys to a focused toolbar
 * (keyboard/shortcutDispatcher.ts), so without this they did nothing at all. Dimmed controls
 * are skipped. The kit's Toolbar (kit 25) moves the keyboard along its own tools itself; an arrow
 * it took is only followed here, by the Tab stop, so one press moves one control. A press with the pointer never takes the keyboard (`keepKeyboard`), so an edit
 * keeps its caret and the arrows keep nudging the selection after a click on the bar.
 *
 * ```mermaid
 * flowchart LR
 *   KEY["keydown in the toolbar"] --> KIT{"taken by the kit's Toolbar?"}
 *   KIT -->|"yes: it moved the keyboard"| FOLLOW["the focused control becomes the Tab stop"]
 *   KIT -->|"no"| STEP{"toolbarStep"}
 *   STEP -->|"arrow, Home, End"| MOVE["focus that control, make it the Tab stop"]
 *   STEP -->|"Escape"| LEAVE["the board takes the keyboard"]
 *   STEP -->|"any other key"| PASS["left to the button or the board"]
 * ```
 */
import {
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent as PointerPress,
  type RefObject,
  useCallback,
  useLayoutEffect,
  useRef,
} from "react";

/**
 * Which way a toolbar runs: its arrows are Left and Right, or Up and Down.
 */
export type ToolbarOrientation = "horizontal" | "vertical";

/**
 * What a key does in a toolbar: move to a control, leave for the board, or nothing.
 */
export type ToolbarStep = { readonly to: number } | { readonly leave: true } | undefined;

/**
 * The attribute that marks a toolbar's one Tab stop.
 */
const TAB_STOP = "data-tab-stop";

/**
 * What a key press does in a toolbar of `count` usable controls, the keyboard on control `at`
 * (any number that is not one of them reads as before the first).
 */
export function toolbarStep(
  key: string,
  at: number,
  count: number,
  orientation: ToolbarOrientation,
): ToolbarStep {
  // Escape, and B as in the reference whiteboard (#186), give the keyboard back to the board.
  if (key === "Escape" || key === "b" || key === "B") return { leave: true };
  if (!Number.isInteger(count) || count <= 0) return undefined;
  const from = Number.isInteger(at) && at >= 0 && at < count ? at : -1;
  const next = orientation === "horizontal" ? "ArrowRight" : "ArrowDown";
  const previous = orientation === "horizontal" ? "ArrowLeft" : "ArrowUp";
  if (key === next) return { to: (from + 1) % count };
  if (key === previous) return { to: from === -1 ? count - 1 : (from - 1 + count) % count };
  if (key === "Home") return { to: 0 };
  if (key === "End") return { to: count - 1 };
  return undefined;
}

/**
 * Every button of a toolbar, and those that can be pressed now, in order. The buttons of a popup
 * the toolbar holds open (a style popover, a menu under a cell) are the popup's own, not the
 * toolbar's.
 */
function buttonsOf(container: HTMLElement): {
  readonly all: HTMLButtonElement[];
  readonly usable: HTMLButtonElement[];
} {
  const all = [...container.querySelectorAll<HTMLButtonElement>("button")].filter((button) =>
    button.closest("[data-toolbar-popup]") === null
  );
  return { all, usable: all.filter((button) => !button.disabled) };
}

/**
 * Makes the toolbar's only Tab stop `stop`, which it remembers while the keyboard is on the
 * toolbar; with none given, the one it remembers, else its first usable control.
 */
export function keepOneTabStop(container: HTMLElement | null, stop?: HTMLButtonElement): void {
  if (container === null) return;
  const { all, usable } = buttonsOf(container);
  const marked = usable.find((button) => button.hasAttribute(TAB_STOP));
  const chosen = stop ?? marked ?? usable[0];
  for (const button of all) {
    button.tabIndex = button === chosen ? 0 : -1;
    // Only a control the keyboard went to is remembered, so a bar whose controls change while
    // the keyboard is elsewhere starts again from its first.
    if (button === stop) button.setAttribute(TAB_STOP, "");
    else if (button !== chosen) button.removeAttribute(TAB_STOP);
  }
}

/**
 * The keyboard left the toolbar: it forgets the control it was on, and Tab comes back to the
 * first.
 */
export function forgetTabStop(container: HTMLElement | null): void {
  if (container === null) return;
  for (const button of container.querySelectorAll("button")) button.removeAttribute(TAB_STOP);
  keepOneTabStop(container);
}

/**
 * Handles one key in a toolbar: moves the keyboard along it or gives it to the board. True when
 * the key was taken.
 */
export function toolbarKey(
  event: Pick<
    KeyboardEvent,
    "key" | "preventDefault" | "isDefaultPrevented" | "altKey" | "ctrlKey" | "metaKey"
  >,
  container: HTMLElement,
  orientation: ToolbarOrientation,
  leave: () => void,
): boolean {
  if (event.altKey || event.ctrlKey || event.metaKey) return false;
  // The kit's Toolbar inside moves the keyboard along its own tools before the key reaches here,
  // and says so by taking the key; moving again would skip a control on every press. The focus
  // it moved makes that control the Tab stop (`onFocus`).
  if (event.isDefaultPrevented()) return false;
  const { usable } = buttonsOf(container);
  const focused = container.ownerDocument.activeElement;
  const at = usable.findIndex((button) => button === focused);
  const step = toolbarStep(event.key, at, usable.length, orientation);
  if (step === undefined) return false;
  event.preventDefault();
  if ("leave" in step) {
    leave();
    return true;
  }
  const button = usable[step.to];
  if (button === undefined) return false;
  keepOneTabStop(container, button);
  button.focus();
  return true;
}

/**
 * Puts the keyboard back on the toolbar when a draw took away the control it was on (#64): onto
 * the usable control now at its place, or the last one. Answers what the keyboard is on now, or
 * null once it is somewhere else.
 */
export function refocusNearest(
  container: HTMLElement | null,
  held: { readonly button: HTMLButtonElement; readonly at: number } | null,
): { readonly button: HTMLButtonElement; readonly at: number } | null {
  if (container === null || held === null) return held;
  if (held.button.isConnected) return held;
  const active = container.ownerDocument.activeElement;
  if (active !== null && active !== container.ownerDocument.body) return null;
  const { usable } = buttonsOf(container);
  const at = Math.min(held.at, usable.length - 1);
  const button = usable[at];
  if (button === undefined) return null;
  keepOneTabStop(container, button);
  button.focus();
  return { button, at };
}

/**
 * A toolbar's keyboard: answers the `onKeyDown`, `onFocus` and `onMouseDown` its container
 * takes, and keeps one Tab stop after every draw.
 */
export function useToolbarKeys(
  container: RefObject<HTMLElement | null>,
  orientation: ToolbarOrientation,
  leave: () => void,
): {
  readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  readonly onFocus: (event: FocusEvent<HTMLElement>) => void;
  readonly onMouseDown: (event: PointerPress<HTMLElement>) => void;
  readonly onBlur: (event: FocusEvent<HTMLElement>) => void;
} {
  // The control the keyboard is on, and its place among the usable ones, so a draw that takes it
  // away puts the keyboard on the nearest one left (#64).
  const held = useRef<{ readonly button: HTMLButtonElement; readonly at: number } | null>(null);
  // After every draw: controls come and go with the selection, and one of them stays the stop.
  useLayoutEffect(() => {
    keepOneTabStop(container.current);
    held.current = refocusNearest(container.current, held.current);
  });
  const onKeyDown = useCallback((event: KeyboardEvent<HTMLElement>) => {
    const element = container.current;
    if (element !== null) toolbarKey(event, element, orientation, leave);
  }, [container, orientation, leave]);
  // A control the keyboard reached by Tab, or a press, becomes the stop it comes back to.
  const onFocus = useCallback((event: FocusEvent<HTMLElement>) => {
    const target = event.target;
    if (!(target instanceof HTMLButtonElement)) return;
    keepOneTabStop(container.current, target);
    const element = container.current;
    const at = element === null ? -1 : buttonsOf(element).usable.indexOf(target);
    held.current = at < 0 ? null : { button: target, at };
  }, [container]);
  // The keyboard leaving the bar for somewhere else makes it forget where it was.
  const onBlur = useCallback((event: FocusEvent<HTMLElement>) => {
    const next = event.relatedTarget;
    const element = container.current;
    if (element !== null && !(next instanceof Node && element.contains(next))) {
      forgetTabStop(element);
      // Gone elsewhere: nothing to come back to. With nowhere named, the control may have been
      // drawn away, which the next draw mends.
      if (next !== null) held.current = null;
    }
  }, [container]);
  return { onKeyDown, onFocus, onMouseDown: keepKeyboard, onBlur };
}

/**
 * A press with the pointer on a toolbar leaves the keyboard where it was: in an edit's field,
 * or on the board, whose arrows go on nudging the selection.
 */
export function keepKeyboard(event: Pick<MouseEvent, "preventDefault">): void {
  event.preventDefault();
}
