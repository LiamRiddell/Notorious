/**
 * @module
 * Where an active embed's player sits and when it must be put away (#182, ADR-0259). The player is
 * a frame over the board at the link card's top left, as wide as the card and 16:9 tall, so a card
 * of the default width plays in a 320 by 180 frame. It follows the camera, and it is removed (the
 * card shows again) as soon as any of these holds: the card is gone, the frame is wholly off
 * screen, or the card is under 200 pixels wide on screen. Pure, so the rules are tested without a
 * browser.
 */
import { EMBED_RATIO } from "@notorious/protocol";

/**
 * The narrowest a player is kept at, in screen pixels.
 */
export const MIN_PLAYER_WIDTH = 200;

/**
 * The board's view: the board point at the top left and the zoom.
 */
export interface PlayerCamera {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

/**
 * The card a player sits on.
 */
export interface PlayerCard {
  readonly x: number;
  readonly y: number;
  readonly w: number;
}

/**
 * Where the player is on screen.
 */
export interface PlayerPlace {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * Why a player is put away.
 */
export type PutAway = "gone" | "off-screen" | "too-small";

/**
 * The player's place, or why it goes. A card that is not there, or numbers that are not numbers,
 * read as gone.
 */
export function playerPlace(
  card: PlayerCard | undefined,
  camera: PlayerCamera | null,
  viewport: { readonly width: number; readonly height: number },
): { readonly place: PlayerPlace } | { readonly putAway: PutAway } {
  if (card === undefined || camera === null) return { putAway: "gone" };
  const numbers = [card.x, card.y, card.w, camera.x, camera.y, camera.zoom];
  if (!numbers.every(Number.isFinite) || card.w <= 0 || camera.zoom <= 0) {
    return { putAway: "gone" };
  }
  const w = card.w * camera.zoom;
  const place = {
    x: (card.x - camera.x) * camera.zoom,
    y: (card.y - camera.y) * camera.zoom,
    w,
    h: w / EMBED_RATIO,
  };
  if (w < MIN_PLAYER_WIDTH) return { putAway: "too-small" };
  const wholly = place.x + place.w <= 0 || place.y + place.h <= 0 ||
    place.x >= viewport.width || place.y >= viewport.height;
  return wholly ? { putAway: "off-screen" } : { place };
}
