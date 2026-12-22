/**
 * @module
 * Hysteresis for a block header's form (design specification 3.2), so a slow zoom across a
 * threshold never flickers: a header goes from full to chip when its block's width on screen falls
 * under the full width, and back to full only when the width reaches the full width plus
 * `block-header-gap` (8, the `space-2` step); from chip to hidden under the hide width and back at
 * the hide width plus the same 8. The form each header had last is kept by block, a Map read and
 * written by id, so the cull allocates nothing and reads no layout.
 */
import { HEADER_FULL_LEAST, HEADER_GAP_PIXELS } from "./blockHeaders.ts";

/**
 * The forms a header can have, `hidden` for none.
 */
type Remembered = "full" | "chip" | "hidden";

/**
 * The form each block's header had when it was last asked for.
 */
const FORMS = new Map<string, Remembered>();

/**
 * The most blocks remembered before the memory starts again, a board's worth.
 */
export const MAX_REMEMBERED_FORMS = 50_000;

/**
 * The form a header takes on a block `width` screen pixels wide, given the form it had last:
 * the plain form by width, held back from growing (hidden to chip, chip to full) until the width
 * is `HEADER_GAP_PIXELS` past the threshold. A width that is not a number shows none. `hide` is the
 * narrowest width a header shows at.
 */
export function steadyForm(id: string, width: number, hide: number): "full" | "chip" | null {
  if (FORMS.size >= MAX_REMEMBERED_FORMS) FORMS.clear();
  const before = FORMS.get(id);
  let form: "full" | "chip" | null = null;
  if (width >= hide) form = width >= HEADER_FULL_LEAST ? "full" : "chip";
  if (before === "chip" && form === "full" && width < HEADER_FULL_LEAST + HEADER_GAP_PIXELS) {
    form = "chip";
  }
  if (before === "hidden" && form === "chip" && width < hide + HEADER_GAP_PIXELS) form = null;
  FORMS.set(id, form ?? "hidden");
  return form;
}

/**
 * Forgets every remembered form, as a board closing does.
 */
export function forgetForms(): void {
  FORMS.clear();
}
