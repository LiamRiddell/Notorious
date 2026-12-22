/**
 * @module
 * A heavy block's pointer at its content document (ADR-0404 §2, #1663): one plain value on the
 * block, `content: { asset }`, written whole so two concurrent re-points settle on one value. The
 * asset is a 26-character vault id, an entry of the vault's asset registry; nothing else is read
 * from it, so a path, a prototype name, a look-alike character or an extra field reads as no
 * pointer at all and is never rewritten by a read.
 */
import { type Infer, object, text } from "@notorious/validation";

/**
 * The form of an asset id: a 26-character vault id in Crockford base 32.
 */
export const CONTENT_ASSET_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * An asset id as a pointer names it.
 */
const POINTED_ASSET = text({
  min: 26,
  max: 26,
  pattern: CONTENT_ASSET_PATTERN,
  description: "The content document's asset, by its id",
});

/**
 * A block's pointer at its content document: exactly one field, the asset it names.
 */
export const CONTENT_POINTER = object({ asset: POINTED_ASSET });

/**
 * A block's pointer at its content document.
 */
export type ContentPointer = Infer<typeof CONTENT_POINTER>;

/**
 * The most assets the core may vouch for in one run.
 */
export const MAX_POINTER_GRANTS = 64;

/**
 * One asset the core vouches a run's writer may point at, with its type (ADR-0404 §2): one it
 * created in the same run, or one it checked the writer can read. Only the core's own runs carry
 * these; an agent's or a page's claim of one is never read.
 */
export const POINTER_GRANT = object({
  asset: POINTED_ASSET,
  type: text({ min: 1, max: 72, pattern: /^[a-z][A-Za-z0-9./+-]{0,71}$/ }),
});

/**
 * One asset the core vouches a run's writer may point at.
 */
export type PointerGrant = Infer<typeof POINTER_GRANT>;
