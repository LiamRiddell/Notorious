/**
 * @module
 * The selected line's toolbar (#62, ADR-0100, #1901) on the real board in both themes: one line,
 * two lines read as one, a line with a block, and the end cap, reverse and line style each set
 * from the bar, a sticky put into a line with Insert into the line (#45), and the cells of
 * the reference whiteboard's bar in the one slot order (ADR-0459): the color dot, the Line style
 * popover with Line jumps, the Add text popover, Add object at the end, and Copy style between
 * lines. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  capsReverseAndWidth,
  insertIntoALine,
  lineAndBlockToolbar,
  lineLookFromTheToolbar,
  oneLineToolbar,
  severalLinesToolbar,
} from "../../../storybook/harness/connectorToolbarPlays.ts";
import {
  addObjectAtTheEnd,
  copyStyleBetweenLines,
  lineColorDot,
  lineStylePopover,
  lineTextPopover,
} from "../../../storybook/harness/lineBarPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The connectors board at 100% with the context toolbar and the menu drawn, as in the app.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "App/Connector toolbar",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "connectors", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * One line selected: Start of line, Reverse direction, End of line and Line style over it.
 */
export const OneLine: Story<BoardStoryArgs> = {
  name: "One line",
  play: () => oneLineToolbar(),
};

/**
 * Two lines that differ: Mixed, and one choice sets both.
 */
export const SeveralLines: Story<BoardStoryArgs> = {
  name: "Several lines, mixed",
  play: () => severalLinesToolbar(),
};

/**
 * A line and a block: only what both offer.
 */
export const LineAndBlock: Story<BoardStoryArgs> = {
  name: "A line and a block",
  play: () => lineAndBlockToolbar(),
};

/**
 * The end cap set to none, the line reversed, then dashed and 4 wide.
 */
export const CapsReverseWidth: Story<BoardStoryArgs> = {
  name: "No end cap, reversed, dashed 4 wide",
  play: () => capsReverseAndWidth(),
};

/**
 * Insert into the line: a sticky put into the middle of a line, which splits in two (#45).
 */
export const InsertBlock: Story<BoardStoryArgs> = {
  name: "Insert into a connector",
  play: () => insertIntoALine(),
};

/**
 * A line given the Dependency look, then One to many, from the Line look menu (#516).
 */
export const LineLook: Story<BoardStoryArgs> = {
  name: "Line look",
  play: lineLookFromTheToolbar,
};

/**
 * The color dot (#1901): a filled dot opening the board's colors, one change for the color chosen.
 */
export const ColorDot: Story<BoardStoryArgs> = {
  name: "Color dot",
  play: lineColorDot,
};

/**
 * Line style (#1901): width, type, pattern, opacity and a Line jumps switch, each choice one
 * change, the switch dimmed on a curved line.
 */
export const LineStylePopover: Story<BoardStoryArgs> = {
  name: "Line style popover",
  play: lineStylePopover,
};

/**
 * Add text (#1901): Add text with Text direction, Text size and Text color under it, dimmed
 * until the line has a label.
 */
export const AddTextPopover: Story<BoardStoryArgs> = {
  name: "Add text popover",
  play: lineTextPopover,
};

/**
 * Add object at the end (#1901): a sticky past the line's end, the line kept, a connector in its
 * style reaching the sticky.
 */
export const AddObjectAtTheEnd: Story<BoardStoryArgs> = {
  name: "Add object at the end",
  play: addObjectAtTheEnd,
};

/**
 * Copy style and Paste style for lines (#1901): Copy style from More on a dashed red elbowed
 * line, Ctrl+Alt+V onto two others as one change, Ctrl+Z takes it back.
 */
export const CopyStyleBetweenLines: Story<BoardStoryArgs> = {
  name: "Copy style between lines",
  play: copyStyleBetweenLines,
};
