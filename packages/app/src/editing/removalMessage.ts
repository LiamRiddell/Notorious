/**
 * @module
 * What an edit says when someone removes the block it is open on (issue #122): who removed it,
 * by the name the board knows them by ("Sam removed this sticky"), "You" when it was the
 * person's own session (another of their windows, or their undo), and "Someone" when the
 * remover is no longer on the board. A name comes from another writer, so it is shown as plain
 * text with the characters that could disguise it taken out.
 */
import { translate } from "../language.ts";

/**
 * Who removed a block, as a board patch says.
 */
export interface Remover {
  readonly block: string;
  readonly name: string | null;
  readonly yours: boolean;
}

/**
 * The most UTF-16 code units of a name a message shows.
 */
export const MAX_REMOVER_NAME = 80;

/**
 * Whether a character is taken out of a name: a control character, half of a character made of
 * two, or a bidirectional embedding, override or isolate mark that could make the name read as
 * something else.
 */
function hidden(character: string): boolean {
  const code = character.codePointAt(0) ?? 0;
  return code < 0x20 || (code >= 0x7f && code <= 0x9f) || (code >= 0xd800 && code <= 0xdfff) ||
    (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069);
}

/**
 * A remover's name as a message shows it: hidden characters made spaces, runs of space made one,
 * and cut to MAX_REMOVER_NAME code units, never through a character made of two. Anything that
 * is not a string, or nothing once cleaned, is no name.
 */
export function shownName(name: unknown): string | null {
  if (typeof name !== "string") return null;
  const visible = [...name].map((character) => hidden(character) ? " " : character).join("");
  const clean = visible.replace(/\s+/g, " ").trim();
  let cut = "";
  for (const character of clean) {
    if (cut.length + character.length > MAX_REMOVER_NAME) break;
    cut += character;
  }
  return cut === "" ? null : cut;
}

/**
 * The message an edit ends with when its block is removed: `noun` is the kind's bare noun
 * ("sticky"), `remover` who removed it, if the patch said.
 */
export function removalMessage(noun: string, remover: Remover | undefined): string {
  if (remover?.yours === true) return translate("rmv.you", { noun });
  const name = shownName(remover?.name);
  return name === null ? translate("rmv.unknown", { noun }) : translate("rmv.by", { name, noun });
}
