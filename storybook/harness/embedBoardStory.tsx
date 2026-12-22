/// <reference lib="dom" />
/**
 * @module
 * The real embed layer over a stand-in board (#182, ADR-0259, ADR-0270): the app's own
 * `EmbedLayer`, its store and its start and stop of a player (`playEmbed`, `stopEmbed`), with one
 * video link card for a board and a camera the play steps pan and zoom. It is the browser test of
 * the acceptance list's third criterion: panning the active embed off the screen removes its
 * frame. The page the frame loads is a real player address, so the test asks nothing of it but to
 * exist and to go.
 */
import { type ReactNode, useEffect } from "react";
import { EmbedLayer, type EmbedSource } from "../../packages/app/src/embedLayer.tsx";
import { type PlaybackWorld, playEmbed, stopEmbed } from "../../packages/app/src/embedPlayback.ts";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";

/**
 * The card the story's board holds: an embed 480 by 270 whose top left is at 100, 100.
 */
export const EMBED_STORY_CARD = Object.freeze({
  id: "card",
  x: 100,
  y: 100,
  w: 480,
  title: "A talk about boards",
  href: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
});

/**
 * The size of the stand-in board on screen.
 */
export const EMBED_STORY_SIZE = Object.freeze({ width: 960, height: 540 });

const SOURCE: EmbedSource = {
  block: (id) => id === EMBED_STORY_CARD.id ? EMBED_STORY_CARD : undefined,
};

/**
 * The app's playback over the page's store, as the board port wires it.
 */
export const EMBED_STORY_PLAYBACK: PlaybackWorld = {
  hrefOf: (block) => SOURCE.block(block)?.href,
  online: () => true,
  playing: () => useBoardStore.getState().playing,
  play: (block) => useBoardStore.getState().setPlaying(block),
  say: () => undefined,
};

/**
 * Puts the player away, as the board screen's `stopPlayer` does.
 */
export function stopStoryPlayer(): void {
  stopEmbed(EMBED_STORY_PLAYBACK);
}

/**
 * Plays the story's card, as Enter on it does.
 */
export function playStoryCard(): boolean {
  return playEmbed(EMBED_STORY_PLAYBACK, EMBED_STORY_CARD.id);
}

/**
 * Starts the story on a camera at the board's origin at 100%, with nothing playing.
 */
function useStart(): void {
  useEffect(() => {
    const store = useBoardStore.getState();
    store.setCamera({ x: 0, y: 0, zoom: 1 });
    store.setPlaying(null);
    return () => useBoardStore.getState().setPlaying(null);
  }, []);
}

/**
 * The stand-in board with the real embed layer over it.
 */
export function EmbedBoardStory(): ReactNode {
  useStart();
  return (
    <div
      className="relative overflow-hidden bg-background"
      style={{ ...EMBED_STORY_SIZE }}
      data-story-canvas=""
    >
      <EmbedLayer
        controller={SOURCE}
        revision={0}
        stop={stopStoryPlayer}
        close={stopStoryPlayer}
      />
    </div>
  );
}
