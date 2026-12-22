/// <reference lib="dom" />
/**
 * @module
 * The player of an embedded video (#182, ADR-0259): the app's own `EmbedPlayerView` over a
 * stand-in canvas, as the embed layer draws it for a playing link card. The frame loads
 * an empty data page here, so the story needs no network; the sandbox, permissions and referrer policy
 * are the real ones. Close player is counted in PLAYER_CLOSES for the play to read.
 */
import type { ReactNode } from "react";
import { EmbedPlayerView } from "../../packages/app/src/embedLayer.tsx";

/**
 * How many times Close player was pressed.
 */
export const PLAYER_CLOSES = { count: 0 };

/**
 * The page the story's frame loads: an empty data page, which reports its load as a real
 * player's page does and needs no network.
 */
const PLAYER_PAGE = "data:text/html,%3Cbody%20style%3D%22background%3A%23222%22%3E";

/**
 * The story's argument: whether the frame is held in its placeholder, as it is while its page
 * loads.
 */
export interface EmbedPlayerStoryArgs {
  readonly waiting?: boolean;
}

/**
 * The embed player story: a 320 by 180 player 40 pixels down and 40 across.
 */
export function EmbedPlayerStory(props: EmbedPlayerStoryArgs): ReactNode {
  return (
    <div
      className="relative bg-background"
      style={{ width: 480, height: 320 }}
      data-story-canvas=""
    >
      <EmbedPlayerView
        src={PLAYER_PAGE}
        label="YouTube: A talk about boards"
        block="card"
        place={{ x: 40, y: 56, w: 320, h: 180 }}
        holdPlaceholder={props.waiting === true}
        onClose={() => {
          PLAYER_CLOSES.count += 1;
        }}
      />
    </div>
  );
}
