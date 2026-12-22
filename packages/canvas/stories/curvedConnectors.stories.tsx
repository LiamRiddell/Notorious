/**
 * @module
 * Curved connectors (#85) on the real board in both themes: every pair of sides joined by a curve
 * that leaves and arrives straight out of its side, and a straight line switched to curved from
 * the toolbar whose curve is then selected by a click at its middle. Story files import only the
 * harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { curvedSheet, switchToCurved } from "../../../storybook/harness/curvedPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The curved sheet, fitted.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Board/Curved connectors",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "curved", count: 0 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Every side to every side, as a curve.
 */
export const EverySidePair: Story<BoardStoryArgs> = {
  name: "Every side pair",
  play: () => curvedSheet(),
};

/**
 * A straight line switched to curved from Line type, then clicked at the curve's middle.
 */
export const SwitchFromTheToolbar: Story<BoardStoryArgs> = {
  name: "Switch a line to curved and select it",
  args: { fixture: "curved", count: 0, contextUi: true },
  play: () => switchToCurved(),
};
