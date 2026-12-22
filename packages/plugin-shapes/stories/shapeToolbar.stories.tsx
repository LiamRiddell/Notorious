/**
 * @module
 * The shape's context toolbar (#92), run in both themes on the board of every outline: one shape's
 * bar with its type first, the type menu turning a rectangle into an oval (its text and line
 * kept, #114) and, with Flowchart picked from its dropdown, into a decision (#1029), two shapes
 * showing Mixed, the fill's popover choosing Blue with the border's popover left open, a custom fill in
 * My colors (#219), and a brand color added, picked and renamed (#221). Story files import only
 * the harness (tools/boundaries.ts, ADR-0020).
 */
import { brandSignal } from "../../../storybook/harness/brandColorPlays.ts";
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  shapeBarMixed,
  shapeBarOne,
  shapeCustomFill,
  shapeFillBlue,
  shapeSwitchKeepsLine,
  shapeTypeFromCategory,
  shapeTypeMenu,
  shapeTypeMenuOpen,
} from "../../../storybook/harness/shapeToolbarPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * Every outline at 100% with the context toolbar and its popups drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/ContextToolbar/Shape",
  render: (args) => <BoardStory {...args} />,
  // The reference whiteboard's basic shapes only, so the board's middle stays where the plays look
  // at 100%.
  args: { fixture: "basic-shapes", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * One hexagon's bar: its type, font, size, alignment, text color, border, fill, Lock and More.
 */
export const OneShape: Story<BoardStoryArgs> = {
  name: "One shape",
  play: shapeBarOne,
};

/**
 * The type menu, opened on Basic, turning the rectangle into an oval.
 */
export const TypeMenu: Story<BoardStoryArgs> = {
  name: "Switch type",
  play: shapeTypeMenu,
};

/**
 * The type menu's dropdown on Flowchart, drawn over the tiles, and Decision turning the rectangle
 * into a decision (#1029).
 */
export const TypeFromCategory: Story<BoardStoryArgs> = {
  name: "Switch type from a category",
  play: shapeTypeFromCategory,
};

/**
 * The type menu left open over the oval: its search, the dropdown on Basic, and Basic's outlines
 * each drawn as itself.
 */
export const TypeMenuOpen: Story<BoardStoryArgs> = {
  name: "Type menu open",
  play: shapeTypeMenuOpen,
};

/**
 * Two shapes of different outlines and fills, the fill's popover open with nothing checked.
 */
export const MixedShapes: Story<BoardStoryArgs> = {
  name: "Mixed shapes",
  play: shapeBarMixed,
};

/**
 * The fill set to Blue, then the border's popover left open.
 */
export const StylePanelOpen: Story<BoardStoryArgs> = {
  name: "Style panel open",
  play: shapeFillBlue,
};

/**
 * A rectangle with text that a line leaves switched to an oval (#114): its text and line stay,
 * and the line ends on the oval at once.
 */
export const SwitchKeepsLine: Story<BoardStoryArgs> = {
  name: "Switch type keeps text and line",
  args: { fixture: "shape-flow" },
  play: shapeSwitchKeepsLine,
};

/**
 * A custom fill from the picker, kept in My colors and removed from there (#219).
 */
export const CustomFill: Story<BoardStoryArgs> = {
  name: "Custom fill and My colors",
  play: shapeCustomFill,
};

/**
 * Signal #ff5a36 added to the vault's brand colors, picked for the triangle, then renamed: the
 * triangle keeps its fill (#221).
 */
export const BrandSignal: Story<BoardStoryArgs> = {
  name: "Brand color added, picked and renamed",
  play: brandSignal,
};
