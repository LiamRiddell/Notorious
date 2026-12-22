/**
 * @module
 * The frame's context toolbar (#179, #98), run in both themes on the two frames board: its format
 * menu, left open over a frame at 4:3, Hide contents, Fit to contents, and the format from the
 * keyboard. Story files import
 * only the harness (tools/boundaries.ts, ADR-0020).
 */
import {
  frameCollapsedShowsItsStrip,
  frameCollapseEdgeCases,
  frameCollapseHidesContents,
} from "../../../storybook/harness/frameCollapsePlays.ts";
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { withReducedMotion } from "../../../storybook/harness/storyMotion.ts";
import {
  ghostsAreNeverHit,
  loadedHiddenStaysHidden,
  reducedHideDrawsNoGhost,
  showFadesIn,
  undoDuringFadeIsClean,
} from "../../../storybook/harness/frameFadePlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  frameFitToContents,
  frameFormatByKeyboard,
  frameFormatMenu,
  frameFormatMenuOpen,
  frameHideContents,
} from "../../../storybook/harness/frameToolbarPlays.ts";

/**
 * Two frames at 100% with the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/ContextToolbar/Frame",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "frames", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The format menu: Custom named, 16:9 chosen.
 */
export const Format: Story<BoardStoryArgs> = {
  name: "Format",
  play: frameFormatMenu,
};

/**
 * The whole bar of a frame at 4:3, its format menu left open (#98).
 */
export const FormatMenuOpen: Story<BoardStoryArgs> = {
  name: "Format menu open",
  args: { zoom: 0.5 },
  play: frameFormatMenuOpen,
};

/**
 * Hide contents, then show them again.
 */
export const HideContents: Story<BoardStoryArgs> = {
  name: "Hide contents",
  play: frameHideContents,
};

/**
 * Fit to contents, on Sprint and on the empty frame.
 */
export const FitToContents: Story<BoardStoryArgs> = {
  name: "Fit to contents",
  play: frameFitToContents,
};

/**
 * The format menu opened from the keyboard.
 */
export const FormatByKeyboard: Story<BoardStoryArgs> = {
  name: "Format from the keyboard",
  play: frameFormatByKeyboard,
};

/**
 * Hide contents and show them again with motion reduced (#2478): the contents leave and return at
 * once, with no fade.
 */
export const HideContentsReducedMotion: Story<BoardStoryArgs> = {
  name: "Hide contents, reduced motion",
  play: () =>
    withReducedMotion(async () => {
      await reducedHideDrawsNoGhost();
      await frameHideContents();
    }),
};

/**
 * Fit to contents with motion reduced (#2478): the frame's box jumps to its fit, with no glide.
 */
export const FitToContentsReducedMotion: Story<BoardStoryArgs> = {
  name: "Fit to contents, reduced motion",
  play: () => withReducedMotion(frameFitToContents),
};

/**
 * A press where a hidden sticky was, during and after the fade, finds none of the frame's contents
 * (#2478): a ghost is only drawn, never in the index.
 */
export const HiddenContentsAreNeverHit: Story<BoardStoryArgs> = {
  name: "Hide contents, a ghost is never hit",
  play: ghostsAreNeverHit,
};

/**
 * Hide contents and undo during the fade (#2478): one clean state, the contents drawn whole.
 */
export const UndoDuringTheFade: Story<BoardStoryArgs> = {
  name: "Hide contents, undone during the fade",
  play: undoDuringFadeIsClean,
};

/**
 * Show contents fades the contents in over the region, after a hide that has finished (#2478).
 */
export const ShowContentsFadesIn: Story<BoardStoryArgs> = {
  name: "Show contents, the contents fade in",
  play: showFadesIn,
};

/**
 * A board loaded again with a hidden frame draws its contents hidden, none fading out (#2478).
 */
export const LoadedHiddenStaysHidden: Story<BoardStoryArgs> = {
  name: "A hidden frame's contents stay hidden when the board loads again",
  play: loadedHiddenStaysHidden,
};

/**
 * Collapse the frame: the stickies it holds are put away and keep their places; expand shows them
 * again (#3511).
 */
export const CollapseHidesContents: Story<BoardStoryArgs> = {
  name: "Collapse hides the frame's contents",
  play: frameCollapseHidesContents,
};

/**
 * A collapsed frame left collapsed: its strip shows a chevron and "Content collapsed", and the
 * stickies it holds are put away (#3558).
 */
export const CollapsedStrip: Story<BoardStoryArgs> = {
  name: "A collapsed frame shows its strip",
  play: frameCollapsedShowsItsStrip,
};

/**
 * Around a collapsed frame (#3511, behavior from #3519): the collapse is one command, a press where
 * a put away sticky was picks nothing hidden, the export still holds the contents, another writer's
 * move is kept through one undo, and a frame deleted while collapsed leaves its contents shown.
 */
export const CollapseEdgeCases: Story<BoardStoryArgs> = {
  name: "Collapse with a press, another writer, undo and a delete",
  play: frameCollapseEdgeCases,
};
