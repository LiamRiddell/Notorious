/**
 * @module
 * The docked panels' one shell (design specification §4.7, #1711), in both themes: Frames, Layers
 * and Comments at one top, bottom and end over the zoom card; Frames to Layers by a cross fade; and
 * Escape giving the keyboard back to the opener.
 * Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  escapeReturnsToOpener,
  framesToLayersCrossFades,
  panelsShareOnePlace,
  pressesReachTheBoardWithAPanel,
} from "../../../storybook/harness/dockedPanelPlays.ts";
import { fitClearsTheChrome } from "../../../storybook/harness/fitClearPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The layers board with its chrome, where every docked panel opens.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Docked panels",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "layers", count: 0, zoom: 0.6, chrome: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Frames, Layers and Comments in turn: one top, one bottom, one end; the zoom card unmoved.
 */
export const OnePlace: Story<BoardStoryArgs> = {
  name: "One place for every panel",
  play: panelsShareOnePlace,
};

/**
 * With a panel docked, nothing but the visible cards takes a press (#1789).
 */
export const PressesReachTheBoardWithAPanel: Story<BoardStoryArgs> = {
  name: "Presses reach the board with a panel docked",
  play: pressesReachTheBoardWithAPanel,
};

/**
 * Frames to Layers: a cross fade, never a frame with no panel.
 */
export const CrossFade: Story<BoardStoryArgs> = {
  name: "Frames to Layers cross fades",
  play: framesToLayersCrossFades,
};

/**
 * Escape closes the panel and the keyboard is back on its opener.
 */
export const EscapeToOpener: Story<BoardStoryArgs> = {
  name: "Escape returns to the opener",
  play: escapeReturnsToOpener,
};

/**
 * With the rail at the start and a panel open at the end, Fit to screen and Fit to selection keep
 * every block and its header clear of both (#1705).
 */
export const FitClearOfTheChrome: Story<BoardStoryArgs> = {
  name: "Fit clear of the chrome",
  play: fitClearsTheChrome,
};
