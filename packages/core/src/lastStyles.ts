/**
 * @module
 * The last style a person used for each kind on a board (#200, ADR-0195), kept by the core in
 * the app data folder under one setting per board, on this device alone: never in the vault and
 * never synced, as a board's camera is. A remember replaces one kind's style whole, so a field a
 * person reset is gone from it; a forget takes the kind out. What is read back is checked whole:
 * anything malformed or oversized reads as no last styles, so the board's kinds draw as their
 * defaults again.
 *
 * ```mermaid
 * flowchart LR
 *   REMEMBER["app.board.style.remember"] --> WITH["withLastStyle: the kind's style replaced"]
 *   FORGET["app.board.style.forget"] --> WITHOUT["withoutLastStyle"]
 *   WITH & WITHOUT --> KEPT["setting lastStyle.b<board>: JSON"]
 *   KEPT --> READ["readLastStyles: checked, corrupt reads as none"]
 * ```
 */
import {
  LAST_STYLES,
  type LastStyle,
  type LastStyles,
  MAX_LAST_STYLE_KINDS,
} from "@notorious/protocol";
import { checkJson } from "@notorious/validation";

/**
 * The app state key a board's last styles are kept under (a setting key: letters and digits).
 * Board ids are unique across vaults, so the board alone names it.
 */
export function lastStylesKey(board: string): string {
  return `lastStyle.b${board.toLowerCase().replace(/[^a-z0-9]/g, "")}`;
}

/**
 * The longest kept value read back: every kind's fields at their longest fit well inside it.
 */
export const MAX_LAST_STYLES_LENGTH = 64_000;

/**
 * No last styles.
 */
const NONE: LastStyles = Object.freeze({});

/**
 * A board's last styles as kept, read back whole: none for a value that is not JSON text of at
 * most MAX_LAST_STYLES_LENGTH characters holding the shape LAST_STYLES describes.
 */
export function readLastStyles(value: unknown): LastStyles {
  if (typeof value !== "string" || value.length > MAX_LAST_STYLES_LENGTH) return NONE;
  const read = checkJson(LAST_STYLES, value);
  return read.ok ? read.value : NONE;
}

/**
 * The last styles with `kind`'s replaced by `style`; an empty style takes the kind out. A kind
 * past the most a board keeps is refused, answered as the styles were.
 */
export function withLastStyle(styles: LastStyles, kind: string, style: LastStyle): LastStyles {
  if (Object.keys(style).length === 0) return withoutLastStyle(styles, kind);
  const known = Object.hasOwn(styles, kind);
  if (!known && Object.keys(styles).length >= MAX_LAST_STYLE_KINDS) return styles;
  // Built on a null prototype, so a kind named as an Object member is only ever a field.
  const next: Record<string, LastStyle> = Object.assign(Object.create(null), styles);
  next[kind] = style;
  return Object.freeze({ ...next });
}

/**
 * The last styles without `kind`'s.
 */
export function withoutLastStyle(styles: LastStyles, kind: string): LastStyles {
  if (!Object.hasOwn(styles, kind)) return styles;
  return Object.freeze(
    Object.fromEntries(Object.entries(styles).filter(([name]) => name !== kind)),
  );
}
