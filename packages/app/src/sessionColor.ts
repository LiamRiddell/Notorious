/**
 * @module
 * The color of a person or an agent on the board, as their cursor is drawn (ADR-0144): the people
 * bar's ring, the edge chips and the presence plugin's frames all read it, so it is the board's,
 * not any one plugin's.
 */
import { pageSceneTheme, peerColor } from "@notorious/canvas";

/**
 * A color as `#rrggbb`, from its 24-bit number; anything outside 0 to 0xffffff reads as black.
 */
export function colorText(color: number): string {
  const value = Number.isInteger(color) && color >= 0 && color <= 0xffffff ? color : 0;
  return `#${value.toString(16).padStart(6, "0")}`;
}

/**
 * The color of `session` in the page's theme now, as its cursor is drawn (ADR-0144): the follow
 * frame's and the people bar's ring (#151).
 */
export function sessionColor(session: string): string {
  // Drawn on a server (a test's static markup) there is no page: the theme's own colors.
  const style = typeof document === "undefined" ? null : getComputedStyle(document.documentElement);
  const read = (token: string) => style?.getPropertyValue(token) ?? "";
  return colorText(peerColor(pageSceneTheme(read), session));
}
