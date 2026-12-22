/**
 * @module
 * The last style a person used for each kind on a board (#200, ADR-0195): what a new block of
 * that kind, or a new line, takes when the person draws it. It is the device's own state, kept by
 * the core in the app data folder per board, never in the vault and never synced, as a board's
 * camera is. The core keeps the fields as given, loosely checked here; the page reads each kind's
 * through the kind's own style reader, so a font or color this build does not know reads as the
 * kind's default.
 *
 * ```mermaid
 * flowchart LR
 *   CHANGE["A person restyles a sticky"] -->|"app.board.style.remember"| CORE["App data: lastStyle.b<board>"]
 *   CORE -->|"app.board.style.read"| PAGE["The page: readStyle per kind"]
 *   PAGE --> NEW["The next sticky they add"]
 * ```
 */
import {
  boolean,
  dictionary,
  type InferReadonly,
  number,
  object,
  refine,
  text,
  union,
} from "@notorious/validation";

/**
 * The most fields one kind's last style holds: more than any kind declares.
 */
export const MAX_LAST_STYLE_FIELDS = 32;

/**
 * The most kinds a board keeps a last style for: more than this build has, with room for newer
 * kinds.
 */
export const MAX_LAST_STYLE_KINDS = 24;

/**
 * A kind's name, or `connector` for lines, as a last style is kept under it.
 */
export const LAST_STYLE_KIND_PATTERN = /^[A-Za-z][A-Za-z0-9]{0,31}$/;

/**
 * A kind a last style is kept for.
 */
export const LAST_STYLE_KIND = refine(
  text({
    max: 32,
    pattern: LAST_STYLE_KIND_PATTERN,
    description: "The block kind, or connector for lines",
  }),
  (name) => !(name in Object.prototype),
  "must not name a member every object has",
);

/**
 * One kind's last style: field names to values, each a short text, a finite number or true or
 * false, as block and line styles hold them.
 */
export const LAST_STYLE = dictionary(
  union([
    text({ max: 64 }),
    number({ min: -1_000_000, max: 1_000_000 }),
    boolean(),
  ]),
  {
    max: MAX_LAST_STYLE_FIELDS,
    names: /^[A-Za-z][A-Za-z0-9]{0,31}$/,
    description: "The style fields, as board.block.style or board.connector.style sets them",
  },
);

/**
 * One kind's last style.
 */
export type LastStyle = InferReadonly<typeof LAST_STYLE>;

/**
 * A board's last styles, by kind.
 */
export const LAST_STYLES = dictionary(LAST_STYLE, {
  max: MAX_LAST_STYLE_KINDS,
  names: LAST_STYLE_KIND_PATTERN,
  description: "Each kind's last style on the board",
});

/**
 * A board's last styles, by kind.
 */
export type LastStyles = InferReadonly<typeof LAST_STYLES>;

/**
 * What `app.board.style.read`, `.remember` and `.forget` answer: the board's last styles now.
 */
export const LAST_STYLES_ANSWER = object({ styles: LAST_STYLES });
