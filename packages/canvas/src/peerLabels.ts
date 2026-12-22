/**
 * @module
 * How a collaborator's cursor is labeled (#147, ADR-0144): their name with the characters that
 * could make it read as something else taken out, cut with an ellipsis past MAX_PEER_NAME
 * characters, on a pill of their color with text dark or light, whichever reads on it. The scene's
 * markers and the card layer both label cursors this way.
 */

import { canvasWords } from "./canvasWords.ts";

/**
 * The most characters of a name a cursor shows before an ellipsis.
 */
export const MAX_PEER_NAME = 24;

/**
 * Whether a character is taken out of a name: a control character, half of a character made of
 * two, a mark of no width, or a bidirectional embedding, override or isolate that could make the
 * name read as something else.
 */
function hidden(character: string): boolean {
  const code = character.codePointAt(0) ?? 0;
  return code < 0x20 || (code >= 0x7f && code <= 0x9f) || (code >= 0xd800 && code <= 0xdfff) ||
    (code >= 0x200b && code <= 0x200f) || (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2060 && code <= 0x2069) || code === 0xfeff;
}

/**
 * A name as a cursor shows it: hidden characters made spaces, runs of space made one, and past
 * MAX_PEER_NAME characters cut to fit with an ellipsis, never through a character made of two.
 * Anything that is not a string, or nothing once cleaned, shows the catalog's word for someone (`canvasWords`).
 */
export function peerLabel(name: unknown): string {
  if (typeof name !== "string") return canvasWords().someone();
  const visible = [...name].map((character) => hidden(character) ? " " : character).join("");
  const characters = [...visible.replace(/\s+/g, " ").trim()];
  if (characters.length === 0) return canvasWords().someone();
  if (characters.length <= MAX_PEER_NAME) return characters.join("");
  return `${characters.slice(0, MAX_PEER_NAME - 1).join("").trimEnd()}…`;
}

/**
 * The most characters of a cursor message a bubble shows (#985, ADR-0238): the protocol's limit,
 * kept here because the canvas does not import the protocol.
 */
export const MAX_PEER_CHAT = 80;

/**
 * A cursor message as a bubble shows it: hidden characters taken out, runs of space made one, the
 * ends trimmed and past MAX_PEER_CHAT characters cut, never through a character made of two.
 * Undefined for anything that is not a string and for text with nothing visible in it, so a
 * hostile writer's message is drawn as plain text or not at all.
 */
export function peerChat(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const visible = [...value].filter((character) => !hidden(character)).join("");
  const characters = [...visible.replace(/ {2,}/g, " ").trim()].slice(0, MAX_PEER_CHAT);
  const shown = characters.join("").trimEnd();
  return shown === "" ? undefined : shown;
}

/**
 * The text color that reads on a pill of `color` (0xRRGGBB): near black on a light color, white
 * on a dark one, by the color's relative luminance.
 */
export function peerTextColor(color: number): number {
  const channel = (shift: number) => {
    const value = ((color >> shift) & 0xff) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0);
  // Where white and black text have the same contrast on the color.
  return luminance > 0.179 ? 0x111827 : 0xffffff;
}
