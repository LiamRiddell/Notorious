/**
 * @module
 *
 * The checks, reads and writes of a block's style.
 */
import { LoroMap } from "loro-crdt";
import {
  BLOCK_STYLE,
  type BlockKind,
  type BlockStyle,
  STYLE_FIELDS,
  STYLE_PATCH,
  type StyleField,
  type StylePatch,
} from "@notorious/protocol";
import { check } from "@notorious/validation";
import { blockDefinition, kindNouns } from "./blocks/registry.ts";
import { checkStyle } from "./blocks/style.ts";
import { BoardError } from "./boardTypes.ts";

/**
 * A style for a block of `kind`, read through the protocol's shape (so a hex code is stored in
 * its one form) and checked against the kind's declarations, or refused by name.
 */
export function checkBlockStyle(kind: BlockKind, style: unknown): BlockStyle {
  const read = check(BLOCK_STYLE, style, "style");
  if (!read.ok) throw new BoardError("bad_style", `${read.problem.path} ${read.problem.message}`);
  return checkedForKind(kind, read.value);
}

/**
 * A style patch for a block of `kind`, read and checked the same way: null resets a field.
 */
export function checkStylePatch(kind: BlockKind, patch: unknown): StylePatch {
  // A frozen patch read before is not read again: one command styling 10,000 blocks hands every
  // block the same frozen patch, so it is read once, not 10,000 times.
  const known = typeof patch === "object" && patch !== null ? READ_PATCHES.get(patch) : undefined;
  if (known !== undefined) return checkedForKind(kind, known);
  const read = check(STYLE_PATCH, patch, "style");
  if (!read.ok) throw new BoardError("bad_style", `${read.problem.path} ${read.problem.message}`);
  if (typeof patch === "object" && patch !== null && Object.isFrozen(patch)) {
    READ_PATCHES.set(patch, read.value);
  }
  return checkedForKind(kind, read.value);
}

/**
 * Frozen patches already read, by the patch given, so a shared one is read once.
 */
const READ_PATCHES = new WeakMap<object, StylePatch>();

/**
 * A style or patch the kind takes all of, or a refusal naming the first field it does not.
 */
function checkedForKind<Style extends BlockStyle | StylePatch>(
  kind: BlockKind,
  style: Style,
): Style {
  const definition = blockDefinition(kind);
  if (definition === undefined) throw new BoardError("bad_kind", `a block is ${kindNouns()}`);
  const refused = checkStyle(definition, style);
  if (refused !== null) throw new BoardError("bad_style", refused.message);
  return style;
}

/**
 * The key of the hidden field that keeps the style fields a block left behind in being converted
 * to another kind (#173, ADR-0225), so converting back restores them.
 */
export const KEPT_STYLE_KEY = "convertedStyle";

/**
 * What every style key starts with.
 */
export const STYLE_KEY_PREFIX = "style.";

/**
 * The key each style field is stored under in a block's map (ADR-0056), one per field.
 */
export const STYLE_KEYS: Readonly<Record<StyleField, string>> = Object.freeze({
  fill: "style.fill",
  fillOpacity: "style.fillOpacity",
  border: "style.border",
  borderOpacity: "style.borderOpacity",
  borderStyle: "style.borderStyle",
  borderWidth: "style.borderWidth",
  cornerRadius: "style.cornerRadius",
  textColor: "style.textColor",
  textOpacity: "style.textOpacity",
  fontFamily: "style.fontFamily",
  fontSize: "style.fontSize",
  textAlign: "style.textAlign",
  verticalAlign: "style.verticalAlign",
  shape: "style.shape",
  widthMode: "style.widthMode",
  pen: "style.pen",
  strokeOpacity: "style.strokeOpacity",
  stickyShape: "style.stickyShape",
  showAuthor: "style.showAuthor",
  linkView: "style.linkView",
  stamp: "style.stamp",
  mapRoot: "style.mapRoot",
  mapLayout: "style.mapLayout",
});

/**
 * Writes each field of a style or patch into a block's map under its style key (`style.fill`): a
 * value is set, null deletes the key so the field reads as the kind's default again. Each field is
 * its own key, so two writers changing different fields of one block both keep their change.
 * `wrote` is told each key written, with its value, or undefined for one deleted.
 */
export function writeStyle(
  block: LoroMap,
  style: BlockStyle | StylePatch,
  wrote: (key: string, value: unknown) => void = () => {},
): void {
  for (const field of STYLE_FIELDS) {
    if (!Object.hasOwn(style, field)) continue;
    const value: unknown = Reflect.get(style, field);
    const key = STYLE_KEYS[field];
    if (value === null) {
      block.delete(key);
      wrote(key, undefined);
    } else if (
      typeof value === "string" || typeof value === "number" || typeof value === "boolean"
    ) {
      block.set(key, value);
      wrote(key, value);
    }
  }
}

/**
 * A block's stored style fields gathered from its plain value's style keys, as `readStyle` reads
 * them. Only the keys of style fields are read, never anything inherited.
 */
export function storedStyleOf(value: unknown): Record<string, unknown> {
  const stored: Record<string, unknown> = {};
  if (typeof value !== "object" || value === null) return stored;
  for (const field of STYLE_FIELDS) {
    const key = STYLE_KEYS[field];
    if (Object.hasOwn(value, key)) stored[field] = Reflect.get(value, key);
  }
  return stored;
}
