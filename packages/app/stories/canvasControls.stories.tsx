/**
 * @module
 * The canvas controls at the bottom right (#133), run in both themes: Fit to screen, Zoom out,
 * the level opening the zoom menu, Zoom in, Help and the minimap's toggle with the minimap above,
 * at 100%, at the 1% and 400% limits, and with the minimap hidden. Story files import only the
 * harness (tools/boundaries.ts, ADR-0020).
 */
import {
  controlsAtHundred,
  controlsAtMaximum,
  controlsAtMinimum,
  controlsHelpMenu,
  controlsMinimapToggle,
  controlsTabInOrder,
  zoomMenuNoSelection,
  zoomMenuRefuses,
  zoomMenuScrollWheel,
  zoomMenuTyped,
} from "../../../storybook/harness/canvasControlsPlays.ts";
import {
  type CanvasControlsArgs,
  CanvasControlsStory,
} from "../../../storybook/harness/canvasControlsStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The controls at 100% with the minimap shown.
 */
const meta: StoryMeta<CanvasControlsArgs> = {
  title: "Board/Canvas controls",
  render: (args) => <CanvasControlsStory {...args} />,
  args: { percent: 100, minimap: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * At 100%, every control enabled.
 */
export const AtHundred: Story<CanvasControlsArgs> = {
  name: "At 100%",
  play: controlsAtHundred,
};

/**
 * At 1%, the furthest out: Zoom out disabled.
 */
export const AtMinimum: Story<CanvasControlsArgs> = {
  name: "At 1%",
  args: { percent: 1 },
  play: controlsAtMinimum,
};

/**
 * At 400%, the closest in: Zoom in disabled.
 */
export const AtMaximum: Story<CanvasControlsArgs> = {
  name: "At 400%",
  args: { percent: 400 },
  play: controlsAtMaximum,
};

/**
 * The minimap hidden: the controls alone, the toggle not pressed.
 */
export const MinimapHidden: Story<CanvasControlsArgs> = {
  name: "Minimap hidden",
  args: { minimap: false },
  play: controlsTabInOrder,
};

/**
 * The minimap's toggle hides and shows it.
 */
export const MinimapToggle: Story<CanvasControlsArgs> = {
  name: "Minimap toggle",
  play: controlsMinimapToggle,
};

/**
 * Help's menu open above the controls, Keyboard shortcuts first.
 */
export const HelpMenu: Story<CanvasControlsArgs> = {
  name: "Help menu",
  play: controlsHelpMenu,
};

/**
 * The zoom menu from the level with a selection: the typed level field focused, Down and Up
 * between it and the rows, and 250 typed gliding to 250% (#137).
 */
export const ZoomMenu: Story<CanvasControlsArgs> = {
  name: "Zoom menu",
  args: { selected: true },
  play: zoomMenuTyped,
};

/**
 * The zoom menu refusing abc and bringing 1000 to 400%, left on its hint.
 */
export const ZoomMenuError: Story<CanvasControlsArgs> = {
  name: "Zoom menu, not a level",
  play: zoomMenuRefuses,
};

/**
 * The zoom menu with nothing selected: Zoom to selection dimmed.
 */
export const ZoomMenuNoSelection: Story<CanvasControlsArgs> = {
  name: "Zoom menu, nothing selected",
  play: zoomMenuNoSelection,
};

/**
 * The zoom menu's Scroll wheel submenu: Pans the board checked, Zooms the board beside it (#2664).
 */
export const ZoomMenuScrollWheel: Story<CanvasControlsArgs> = {
  name: "Zoom menu, Scroll wheel",
  play: zoomMenuScrollWheel,
};
