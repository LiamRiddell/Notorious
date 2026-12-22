/**
 * @module
 * The few fixed numbers and names the board controller keeps, apart from its own code.
 */
import { PEER_INTERVAL_MS } from "@notorious/canvas";

/**
 * How often the person's pointer is sent to others, at most, in milliseconds: the interval the
 * cursors others see glide over (#621).
 */
export const PRESENCE_MS = PEER_INTERVAL_MS;

/**
 * The command that removes a block, whose blocks leave the selection before it runs.
 */
export const REMOVE_COMMAND = "board.block.remove";

/**
 * Below this zoom the kit's cards are not drawn, so a card whose name is to be typed on it is
 * brought up to be read first: the card layer's own threshold (kitCards.ts).
 */
export const NAMING_ZOOM = 0.35;
