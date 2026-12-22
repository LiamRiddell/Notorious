/**
 * @module
 * @notorious/model/limits: how much a block holds, without the CRDT. The page imports this entry
 * point to hold text it plans, such as a replacement, to the same limits the board refuses at, so
 * the page never bundles Loro.
 */
export { MAX_TEXT } from "./src/limits.ts";
export { textLimitOf } from "./src/textLimit.ts";
