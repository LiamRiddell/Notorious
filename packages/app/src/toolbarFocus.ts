/**
 * @module
 * Ctrl or Cmd with Enter takes the keyboard to the selection's context toolbar (#64), as the
 * reference whiteboard's does: onto its first control that can be used, which becomes the toolbar's
 * one Tab stop, so Left and Right move along it from there and Escape gives the keyboard back to
 * the board with the selection kept (toolbarKeys.ts). With no toolbar shown, nothing moves.
 */
import { keepOneTabStop } from "./toolbarKeys.ts";

/**
 * What finds the context toolbar while it is shown.
 */
const SHOWN_TOOLBAR = "[data-context-toolbar][data-visible='true']";

/**
 * Moves the keyboard onto the shown context toolbar's first usable control, outside any popup it
 * opened; false when no toolbar is shown or none of its controls can be used.
 */
export function focusContextToolbar(root: ParentNode = document): boolean {
  const toolbar = root.querySelector<HTMLElement>(SHOWN_TOOLBAR);
  if (toolbar === null) return false;
  const first = [...toolbar.querySelectorAll<HTMLButtonElement>("button")].find((button) =>
    !button.disabled && button.closest("[data-toolbar-popup]") === null
  );
  if (first === undefined) return false;
  keepOneTabStop(toolbar, first);
  first.focus();
  return true;
}
