/**
 * @module
 * A board's layers on the canvas (#135, ADR-0134), in both themes: a sticky and a frame on
 * "Review" draw over a sticky on Default whatever their keys; hidden, "Review" leaves the screen,
 * a click and Select all; locked, its blocks stay put; moved under Default, it draws under it.
 * The Layers panel (#140) adds, hides, locks, moves and renames layers by hand.
 * Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  layersPanelByHand,
  layersStackHideAndLock,
} from "../../../storybook/harness/layerPlays.ts";
import {
  layersDragDrops,
  layersDragHeld,
  layersDragReducedMotion,
} from "../../../storybook/harness/rowDragPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The layers board at 60%, with the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Layers",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "layers", count: 0, zoom: 0.6, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Stacked by layer, hidden, locked, moved under Default, and kept across a reload.
 */
export const StackHideAndLock: Story<BoardStoryArgs> = {
  name: "Stacked, hidden and locked by layer",
  play: layersStackHideAndLock,
};

/**
 * The Layers panel by hand: add, hide, lock, Move to layer, the active layer, reorder and rename.
 */
export const PanelByHand: Story<BoardStoryArgs> = {
  name: "The Layers panel by hand",
  args: { chrome: true },
  play: layersPanelByHand,
};

/**
 * A row held over another: it shows pressed, and the insertion line with its dot shows under the
 * row it would land beside (design specification 4.22). The picture is taken mid-drag.
 */
export const DragHeld: Story<BoardStoryArgs> = {
  name: "A row dragged, the insertion line shown",
  args: { chrome: true },
  play: layersDragHeld,
};

/**
 * A row dropped between rows restacks its layer; Alt with Down lands the same order; a drag let go
 * with Escape, or dropped on its own row, changes nothing.
 */
export const DragToRestack: Story<BoardStoryArgs> = {
  name: "Drag a row to a new place",
  args: { chrome: true },
  play: layersDragDrops,
};

/**
 * Under reduced motion the dropped row jumps with no glide.
 */
export const DragReducedMotion: Story<BoardStoryArgs> = {
  name: "Reduced motion: a dropped row jumps",
  args: { chrome: true },
  play: layersDragReducedMotion,
};
