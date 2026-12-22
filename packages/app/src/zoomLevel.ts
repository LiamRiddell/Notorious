/**
 * @module
 * A zoom level typed into the zoom menu's field (#137): a number of percent, with decimals and an
 * optional `%`, read strictly so that nothing else moves the view. A level outside 1% to 400% is
 * brought inside with a hint, the field left as it is, since the level was taken (#1321); anything
 * that is not a level leaves the view where it is, marks the field invalid and says what the field
 * takes.
 */
import { MAX_ZOOM, MIN_ZOOM } from "@notorious/canvas";

/**
 * The longest text the field reads; anything longer is not a level.
 */
export const MAX_LEVEL_TEXT = 16;

/**
 * What the field says when it cannot use what was typed, or brought it inside the range.
 */
export const LEVEL_HINT = "Type a zoom from 1% to 400%";

/**
 * A typed level: the zoom to glide to (1 is 100%) and whether it was brought inside the range,
 * or a refusal.
 */
export type TypedLevel =
  | { readonly ok: true; readonly zoom: number; readonly clamped: boolean }
  | { readonly ok: false };

/**
 * Digits, an optional decimal part and an optional `%`, with spaces around: ASCII only, so
 * full-width digits, signs, exponents and words are refused.
 */
const LEVEL = /^ *([0-9]{1,6}(?:\.[0-9]{1,4})?|\.[0-9]{1,4}) *%? *$/;

/**
 * The line under the field: what it says, and whether the field is marked invalid with it. Only
 * a refusal marks the field; a level brought inside the range is a status, not an error.
 */
export interface LevelHint {
  readonly text: string;
  readonly invalid: boolean;
}

/**
 * What Enter in the field does with what was typed: a level inside the range glides there and
 * closes the menu; one outside glides to the nearest end, writes that level into the field and
 * says the range, the field not marked; anything else moves nothing and marks the field.
 */
export type LevelSubmit =
  | { readonly kind: "applied"; readonly zoom: number }
  | {
    readonly kind: "clamped";
    readonly zoom: number;
    readonly text: string;
    readonly hint: LevelHint;
  }
  | { readonly kind: "refused"; readonly hint: LevelHint };

/**
 * What submitting `text` in the zoom field does.
 */
export function submitLevel(text: unknown): LevelSubmit {
  const typed = readTypedLevel(text);
  if (!typed.ok) return { kind: "refused", hint: { text: LEVEL_HINT, invalid: true } };
  if (!typed.clamped) return { kind: "applied", zoom: typed.zoom };
  return {
    kind: "clamped",
    zoom: typed.zoom,
    text: levelText(typed.zoom),
    hint: { text: LEVEL_HINT, invalid: false },
  };
}

/**
 * Reads what was typed in the zoom field.
 */
export function readTypedLevel(text: unknown): TypedLevel {
  if (typeof text !== "string" || text.length > MAX_LEVEL_TEXT) return { ok: false };
  const match = LEVEL.exec(text);
  const digits = match?.[1];
  if (digits === undefined) return { ok: false };
  const percent = Number(digits);
  if (!Number.isFinite(percent)) return { ok: false };
  const zoom = percent / 100;
  const kept = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
  return { ok: true, zoom: kept, clamped: kept !== zoom };
}

/**
 * The level the field starts with: the zoom in whole percent.
 */
export function levelText(zoom: number): string {
  const percent = Number.isFinite(zoom) ? Math.round(zoom * 100) : 100;
  return `${Math.min(MAX_ZOOM * 100, Math.max(MIN_ZOOM * 100, percent))}%`;
}
