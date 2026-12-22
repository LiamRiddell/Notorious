/**
 * @module
 * Starting and stopping an embed's player (#182, ADR-0259), the page's end of `app.embed.activate`
 * and `app.embed.deactivate`. Which card plays is the person's own, held on this window only: it is
 * never written to the board, never sent to the collaboration server and never offered to an
 * agent, so a second client does not see the first one's player as active, and an agent cannot
 * make a person's window connect to a video site. One player at a time: playing another card puts
 * the first away.
 */
import { type BoardMessage, failure } from "./boardMessage.ts";
import { readEmbed } from "@notorious/protocol";

/**
 * What playback reads and does, passed in so it runs without a window.
 */
export interface PlaybackWorld {
  /**
   * The address of a block on the board, or undefined for a block that is not there or links
   * nowhere.
   */
  readonly hrefOf: (block: string) => string | undefined;
  /**
   * Whether the computer is online.
   */
  readonly online: () => boolean;
  /**
   * The card that plays now, or null.
   */
  readonly playing: () => string | null;
  /**
   * Makes `block` the card that plays, or null for none.
   */
  readonly play: (block: string | null) => void;
  /**
   * Says something to the person.
   */
  readonly say: (message: BoardMessage) => void;
}

/**
 * What the person is told when a card cannot play.
 */
export const CANNOT_PLAY = "This link can't be played here. Use Open link instead.";

/**
 * What the person is told when the computer is offline.
 */
export const OFFLINE = "You are offline";

/**
 * Starts the player of `block`. Refuses, saying why, a block that is not a listed provider's video
 * and a computer that is offline; playing the card already playing changes nothing. Answers whether
 * the card plays now.
 */
export function playEmbed(world: PlaybackWorld, block: string): boolean {
  if (readEmbed(world.hrefOf(block)) === undefined) {
    world.say(failure(CANNOT_PLAY));
    return false;
  }
  if (!world.online()) {
    world.say(failure(OFFLINE));
    return false;
  }
  if (world.playing() !== block) world.play(block);
  return true;
}

/**
 * Puts the player away. Answers whether one was playing.
 */
export function stopEmbed(world: PlaybackWorld): boolean {
  if (world.playing() === null) return false;
  world.play(null);
  return true;
}
