/**
 * @module
 * Laying blocks out by their connectors from the context toolbar's Layout menu, run in both
 * themes: three stickies, one joined to the other two, laid out as a flow left to right and then
 * top to bottom, each one change; the same three spread out by their connectors (#552); as a tree
 * from the bottom up and then as a mind map (#1264); as a radial tree and then a circle (#1265);
 * as a tree from the right-click menu's Layout; and as a grid and then packed tightly (#1266).
 * Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  layOutAsFlow,
  layOutAsGridThenPack,
  layOutAsRadialAndCircle,
  layOutAsTreeAndMindMap,
  layOutFromTheRightClickMenu,
  spreadOutByConnectors,
} from "../../../storybook/harness/flowLayoutPlays.ts";

/**
 * The sticky colors board with the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/ContextToolbar/Flow layout",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "colored", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Three joined stickies laid out left to right, then top to bottom.
 */
export const LayOutAsFlow: Story<BoardStoryArgs> = {
  name: "Left to right, then top to bottom",
  play: layOutAsFlow,
};

/**
 * The three joined stickies spread out by their connectors.
 */
export const SpreadOut: Story<BoardStoryArgs> = {
  name: "Spread out by connectors",
  play: spreadOutByConnectors,
};

/**
 * The three joined stickies laid out as a tree from the bottom up, then as a mind map.
 */
export const TreeAndMindMap: Story<BoardStoryArgs> = {
  name: "Tree, then mind map",
  play: layOutAsTreeAndMindMap,
};

/**
 * The three joined stickies laid out as a radial tree, then on a circle.
 */
export const RadialAndCircle: Story<BoardStoryArgs> = {
  name: "Radial, then circle",
  play: layOutAsRadialAndCircle,
};

/**
 * The right-click menu holds Arrange and no Layout row (ADR-0417 N1); the three joined stickies
 * are laid out as a tree from the toolbar's Layout cell instead.
 */
export const FromTheRightClickMenu: Story<BoardStoryArgs> = {
  name: "Layout is not in the right-click menu",
  play: layOutFromTheRightClickMenu,
};

/**
 * Three stickies, one made larger, laid out as a grid and then packed tightly.
 */
export const GridThenPack: Story<BoardStoryArgs> = {
  name: "Grid, then pack tightly",
  play: layOutAsGridThenPack,
};
