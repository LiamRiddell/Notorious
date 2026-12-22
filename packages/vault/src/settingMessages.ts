/**
 * @module
 * The vault worker's messages that change a setting kept in the vault tree, kept apart from
 * `vaultMessages.ts` so that file stays within its size: the vault's brand colors (ADR-0182) and
 * the rail's pinned tools (ADR-0465). They are read field by field by the same `variant` as every
 * other message and answered the same way.
 *
 * | Message | Fields | Answer |
 * | --- | --- | --- |
 * | `vault.rail.layout.set` | `pinned` (the pinned tool ids, in order, at most 50) | the rail layout as it now is: its `state` and its `pinned` ids |
 * | `vault.brand.color.add` | `color` (its id), `name`, `hex`, `before` (an id, or null for last) | the brand colors as they now are |
 * | `vault.brand.color.rename` | `color`, `name` | the brand colors as they now are |
 * | `vault.brand.color.remove` | `color` | the brand colors as they now are |
 * | `vault.brand.color.reorder` | `color`, `before` (an id, or null for last) | the brand colors as they now are |
 */
import { literal, nullable, number, object } from "@notorious/validation";
import { BRAND_COLOR_ID, BRAND_COLOR_NAME, MY_COLOR, RAIL_PINNED } from "@notorious/protocol";

/**
 * A request id: a whole number from 0 to 2^53 - 1, chosen by the core.
 */
const REQUEST_ID = number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true });

/**
 * The schemas of the setting messages, for the worker's `variant` to spread in.
 */
export const SETTING_MESSAGES = [
  object({ type: literal("vault.rail.layout.set"), id: REQUEST_ID, pinned: RAIL_PINNED }),
  object({
    type: literal("vault.brand.color.add"),
    id: REQUEST_ID,
    color: BRAND_COLOR_ID,
    name: BRAND_COLOR_NAME,
    hex: MY_COLOR,
    before: nullable(BRAND_COLOR_ID),
  }),
  object({
    type: literal("vault.brand.color.rename"),
    id: REQUEST_ID,
    color: BRAND_COLOR_ID,
    name: BRAND_COLOR_NAME,
  }),
  object({ type: literal("vault.brand.color.remove"), id: REQUEST_ID, color: BRAND_COLOR_ID }),
  object({
    type: literal("vault.brand.color.reorder"),
    id: REQUEST_ID,
    color: BRAND_COLOR_ID,
    before: nullable(BRAND_COLOR_ID),
  }),
] as const;
