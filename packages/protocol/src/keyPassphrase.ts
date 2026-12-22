/**
 * @module
 * The passphrase the encrypted file of the model keys is unlocked with (#1462, #1538, ADR-0352).
 */

/**
 * The length of the passphrase the encrypted key file is unlocked with, in UTF-16 units (#1462,
 * #1538): long enough that the key derived from it is worth something, short enough to remember.
 * The page, the `app.keys.unlock` command and the file's store all hold to it.
 */
export const KEY_PASSPHRASE_LENGTH: { readonly min: number; readonly max: number } = Object
  .freeze({ min: 8, max: 256 });
