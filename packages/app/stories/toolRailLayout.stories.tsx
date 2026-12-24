/**
 * @module
 * The tool rail's layout (#207), run in both themes: the More tools panel left open beside the
 * rail, its search, a reordered rail, Frame unpinned from the panel and pinned back, and a rail
 * button's right-click menu moving a tool. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020). The one-time scroll wheel banner waits while the panel is open,
 * in windows of 800 by 600 and 600 by 450 (#3968).
 */
import {
  railMenuMovesATool,
  reorderedRailShows,
  toolsPanelLeftOpen,
  toolsPanelOpens,
  toolsPanelSearches,
  unpinsFrameAndPinsItBack,
} from "../../../storybook/harness/railLayoutPlays.ts";
import {
  hintReturnsWhenMoreToolsCloses,
  hintWaitsForMoreTools,
} from "../../../storybook/harness/railWheelHintPlays.ts";
import { RailStory, type RailStoryArgs } from "../../../storybook/harness/railStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The app's rail with its default layout.
 */
const meta: StoryMeta<RailStoryArgs> = {
  title: "Board/ToolRail layout",
  render: (args) => <RailStory {...args} />,
  args: { slots: "app", height: 0, undo: 0, redo: 0, tool: "select", flyout: "", layout: "" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The + opens the panel 8 pixels right of the rail, 450 wide.
 */
export const PanelOpens: Story<RailStoryArgs> = {
  name: "More tools panel opens",
  play: toolsPanelOpens,
};

/**
 * The panel left open beside the rail, as a person sees it.
 */
export const PanelAtRest: Story<RailStoryArgs> = {
  name: "More tools panel at rest",
  args: { layout: "panel" },
  play: toolsPanelLeftOpen,
};

/**
 * Searching the panel by name.
 */
export const PanelSearch: Story<RailStoryArgs> = {
  name: "Search the panel",
  play: toolsPanelSearches,
};

/**
 * A reordered rail: Frame second, the note unpinned.
 */
export const ReorderedRail: Story<RailStoryArgs> = {
  name: "A reordered rail",
  args: { layout: "reordered" },
  play: reorderedRailShows,
};

/**
 * Unpins Frame from the panel and pins it back at the end of the rail.
 */
export const UnpinAndPin: Story<RailStoryArgs> = {
  name: "Unpin Frame and pin it back",
  play: unpinsFrameAndPinsItBack,
};

/**
 * A right-click on Frame moves it up a place.
 */
export const RailMenu: Story<RailStoryArgs> = {
  name: "Right-click Move up",
  play: railMenuMovesATool,
};

/**
 * The scroll wheel banner and the open panel in a window of 800 by 600: the banner waits, the
 * panel's search field is uncovered, and the banner returns when the panel closes.
 */
export const WheelHintAt800: Story<RailStoryArgs> = {
  name: "The scroll hint waits for More tools at 800 by 600",
  args: { width: 800, height: 600, wheelHint: true },
  play: hintWaitsForMoreTools,
};

/**
 * The same in a window of 600 by 450, the smallest the app supports.
 */
export const WheelHintAt600: Story<RailStoryArgs> = {
  name: "The scroll hint waits for More tools at 600 by 450",
  args: { width: 600, height: 450, wheelHint: true },
  play: hintWaitsForMoreTools,
};

/**
 * Closing the panel brings the waiting banner back, still to be answered.
 */
export const WheelHintReturns: Story<RailStoryArgs> = {
  name: "The scroll hint returns when More tools closes",
  args: { width: 800, height: 600, wheelHint: true },
  play: hintReturnsWhenMoreToolsCloses,
};
