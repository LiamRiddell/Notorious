/**
 * @module
 * What the core hands the vault worker by moving it, not copying it.
 */

/**
 * The buffer of a file the core owns, to be moved to the vault worker instead of copied: a 30 MB
 * picture copied is 10 to 15 ms of the core's thread. Nothing the core keeps reads the bytes after
 * they are sent.
 */
export function movable(bytes: Uint8Array): Transferable[] {
  return bytes.buffer instanceof ArrayBuffer ? [bytes.buffer] : [];
}
