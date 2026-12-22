/**
 * @module
 *
 * The gap, card layer and scene factory types the board controller is given.
 */
import { BoardScene, type CardLayer, type SceneEvents, type SceneTheme } from "@notorious/canvas";

/**
 * How far right of a frame Add frame after puts the new one, in board units (#104).
 */
export const FRAME_AFTER_GAP = 80;

/**
 * A card layer the controller connects to the scene: the heights it draws cards at, when it
 * has drawn more of them, and letting go of every card as the board closes.
 */
export type CardsWithHooks = CardLayer & {
  onHeight: (id: string, height: number, width?: number) => void;
  onDrawn: () => void;
  clear(): void;
};

/**
 * Makes the scene a board is drawn in: `BoardScene.create`, or a stand-in in tests.
 */
export type SceneFactory = (
  host: HTMLElement,
  events: SceneEvents,
  theme: SceneTheme,
  cards: CardLayer | null,
) => Promise<BoardScene>;
