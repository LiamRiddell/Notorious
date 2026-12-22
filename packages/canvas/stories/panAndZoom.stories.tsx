/**
 * @module
 * Panning and zooming as the reference whiteboard audit asks (#21,
 * docs/features/canvas-interactions.md), on the real board in both themes (#1377): Space and a
 * drag, the hand tool, the arrow keys with nothing selected, the fit keys and the eased zoom keys.
 * Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  arrowsPanTheView,
  fitKeysFit,
  handToolDragPans,
  spaceDragPans,
  zoomKeysGlide,
} from "../../../storybook/harness/panZoomPlays.ts";
import {
  zoomStepAtOnceUnderReducedMotion,
  zoomStepsGlideWithoutAJump,
} from "../../../storybook/harness/zoomGlidePlays.ts";
import {
  panCarriesOnAfterAThrow,
  panStopsAtTheReleaseUnderReducedMotion,
} from "../../../storybook/harness/inertiaPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * One block of each kind at 100%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Pan and zoom",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "per-kind", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Space held turns a drag from a block into a pan, under the grab cursors.
 */
export const SpaceDrag: Story<BoardStoryArgs> = {
  name: "Space and a drag pan",
  play: spaceDragPans,
};

/**
 * H picks the hand, whose drag pans from anywhere.
 */
export const HandTool: Story<BoardStoryArgs> = {
  name: "The hand tool pans",
  play: handToolDragPans,
};

/**
 * The arrow keys move the view with nothing selected.
 */
export const ArrowsPan: Story<BoardStoryArgs> = {
  name: "Arrows pan with nothing selected",
  play: arrowsPanTheView,
};

/**
 * Shift+1 fits the board, Shift+2 the selection, Alt+1 as Shift+1.
 */
export const FitKeys: Story<BoardStoryArgs> = {
  name: "Shift+1 and Shift+2 fit",
  play: fitKeysFit,
};

/**
 * Ctrl+0 glides to exactly 100%.
 */
export const ZoomGlides: Story<BoardStoryArgs> = {
  name: "Ctrl+0 glides to 100%",
  play: zoomKeysGlide,
};

/**
 * Two quick Ctrl+= presses glide from 100% to 150% with no jump (#1730, 4.18.8 check 4).
 */
export const ZoomStepsGlide: Story<BoardStoryArgs> = {
  name: "Zoom steps glide",
  play: zoomStepsGlideWithoutAJump,
};

/**
 * With reduced motion a zoom step lands at once.
 */
export const ZoomStepReducedMotion: Story<BoardStoryArgs> = {
  name: "Zoom step under reduced motion",
  play: zoomStepAtOnceUnderReducedMotion,
};

/**
 * A fast middle drag let go carries the board on and slows it to a stop, and a press stops it
 * (#1728, 4.18.8 check 5).
 */
export const PanInertia: Story<BoardStoryArgs> = {
  name: "Pan carries on after a throw",
  // Where the glide stops depends on how fast the machine draws its frames (#1728, ADR-0020).
  tags: ["unsteady-picture"],
  play: panCarriesOnAfterAThrow,
};

/**
 * With reduced motion the board stops at the release.
 */
export const PanInertiaReducedMotion: Story<BoardStoryArgs> = {
  name: "Pan under reduced motion",
  play: panStopsAtTheReleaseUnderReducedMotion,
};
