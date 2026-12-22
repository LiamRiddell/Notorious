/**
 * @module
 * Whether a block on the page is of a kind this build does not know, a later version's (#1570):
 * the core hands such a block over as a plain card marked `foreign`, at its stored place and size,
 * and the page draws it as a read-only placeholder, never as the plain card it is carried as.
 */

/**
 * Whether `block` is a later version's block, read from its own `foreign` field.
 */
export function isForeignBlock(block: object | undefined): boolean {
  return block !== undefined && "foreign" in block && block.foreign === true;
}
