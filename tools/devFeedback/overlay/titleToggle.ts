/// <reference lib="dom" />
/**
 * @module
 * The overlay's button in the app's title bar: a ghost icon button that opens and closes the inbox
 * of every thread. The app leaves a slot in its title bar for a script on the page to fill; this
 * file builds the one button the overlay puts there.
 */
import { make } from "./parts.ts";

/**
 * The inbox toggle as the kit draws a ghost icon button on the app ground, built by hand because
 * the overlay holds no React: the kit's classes and data attributes carry its look, hover, pressed
 * and focus states, and the icon is a plain speech bubble that takes the button's color.
 */
export function titleToggle(document: Document): HTMLButtonElement {
  const button = make(document, "button", "nui-button text-body-medium");
  button.type = "button";
  button.setAttribute("data-slot", "button");
  button.setAttribute("data-variant", "ghost");
  button.setAttribute("data-size", "icon");
  button.setAttribute("data-surface", "ground");
  button.setAttribute("data-feedback-toggle", "");
  button.setAttribute("aria-label", "Feedback threads");
  button.setAttribute("data-tip", "Feedback threads");
  button.setAttribute("aria-keyshortcuts", "Alt+Shift+P");
  // The SVG namespace, which `createElement` would leave out.
  const svg = "http://www.w3.org/2000/svg";
  const icon = document.createElementNS(svg, "svg");
  icon.setAttribute("class", "nui-icon nui-button__icon");
  icon.setAttribute("data-slot", "icon");
  icon.setAttribute("width", "20");
  icon.setAttribute("height", "20");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("fill", "currentColor");
  icon.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(svg, "path");
  path.setAttribute("d", "M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2z");
  icon.append(path);
  button.append(icon);
  return button;
}

/**
 * Puts the toggle in the app's title bar slot (`[data-title-items]`) when the page has one, building
 * it the first time or again when the slot was redrawn, and drops it when the slot is gone. Answers
 * the toggle now (null when the page has no slot) and whether that changed.
 */
export function mountTitleToggle(
  document: Document,
  current: HTMLButtonElement | null,
  open: boolean,
  onPress: () => void,
): { readonly toggle: HTMLButtonElement | null; readonly changed: boolean } {
  const slot = document.querySelector("[data-title-items]");
  if (slot === null) return { toggle: null, changed: current !== null };
  if (current !== null && slot.contains(current)) return { toggle: current, changed: false };
  const toggle = titleToggle(document);
  toggle.setAttribute("aria-pressed", String(open));
  toggle.addEventListener("click", onPress);
  slot.append(toggle);
  return { toggle, changed: true };
}
