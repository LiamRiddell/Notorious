/**
 * @module
 * The text block's stories (#171, #172, ADR-0079): its card in auto and fixed width, selected
 * with its instance mounted, edited where it sits, the Text tool and its handles through real keys
 * and gestures, and a text block left empty going away, in both themes.
 */
import { cardDrawnByItsView } from "../../../storybook/harness/blockPlays.ts";
import { typingReplacesSticky } from "../../../storybook/harness/editingPlays.ts";
import {
  autoWidthGrowsAsTyped,
  cornerScalesTheType,
  dragDrawsAFixedWidth,
  emptyTextGoes,
  selectingMountsText,
  sideSetsTheWidth,
  textEditsWhereItSits,
  textToolAddsAndTypes,
} from "../../../storybook/harness/textPlays.ts";
import {
  autoWidthFromTheBar,
  hoverOutlinesTheText,
  textDrawnAtTheZoom,
  textDrawnWithoutKitCards,
  turnedTextDrawsTurned,
} from "../../../storybook/harness/textStatePlays.ts";
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The text block's stories: a heading in auto width and a paragraph in fixed width, at 100%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/Text",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "text", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Auto width: the kit's TextBlock as wide as its text.
 */
export const AutoWidth: Story<BoardStoryArgs> = {
  name: "Auto width",
  play: () => cardDrawnByItsView("text-auto", ["Big idea"]),
};

/**
 * Fixed width: the paragraph wraps at the width its side handle set.
 */
export const FixedWidth: Story<BoardStoryArgs> = {
  name: "Fixed width",
  play: () => cardDrawnByItsView("text-fixed", ["A paragraph that wraps"]),
};

/**
 * Selected: its instance mounts and its Edit row heads the menu.
 */
export const Selected: Story<BoardStoryArgs> = {
  name: "Selected",
  play: () => selectingMountsText("text-auto"),
};

/**
 * Edited where it sits: a double click, typing and Escape send a text insert, and its size.
 */
export const Editing: Story<BoardStoryArgs> = {
  name: "Editing",
  play: () => textEditsWhereItSits("text-fixed"),
};

/**
 * A key typed with it selected replaces its text, as on a sticky (#124).
 */
export const TypingReplaces: Story<BoardStoryArgs> = {
  name: "Typing replaces",
  play: () => typingReplacesSticky("text-auto"),
};

/**
 * Auto width grows as it is typed, staying one line.
 */
export const GrowsAsTyped: Story<BoardStoryArgs> = {
  name: "Grows as typed",
  play: () => autoWidthGrowsAsTyped("text-auto"),
};

/**
 * T and a click add a text block and open it to type.
 */
export const TextTool: Story<BoardStoryArgs> = {
  name: "Text tool",
  play: () => textToolAddsAndTypes(),
};

/**
 * A drag with the Text tool adds one at the width drawn.
 */
export const DrawnWidth: Story<BoardStoryArgs> = {
  name: "Drawn width",
  play: () => dragDrawsAFixedWidth(),
};

/**
 * A side handle sets the width, the type unchanged.
 */
export const SideHandle: Story<BoardStoryArgs> = {
  name: "Side handle",
  play: () => sideSetsTheWidth("text-auto"),
};

/**
 * A corner handle scales the type with the box.
 */
export const CornerHandle: Story<BoardStoryArgs> = {
  name: "Corner handle",
  play: () => cornerScalesTheType("text-auto", 36),
};

/**
 * Left empty: a text block added and left without typing goes with no undo step; one cleared
 * and left goes, and one undo brings it back with its text (#172).
 */
export const LeftEmpty: Story<BoardStoryArgs> = {
  name: "Left empty",
  play: () => emptyTextGoes("text-auto"),
};

/**
 * The pointer over the text block outlines it; over empty board the outline goes (#1877).
 */
export const Hover: Story<BoardStoryArgs> = {
  name: "Hover",
  play: () => hoverOutlinesTheText("text-auto"),
};

/**
 * A text block turned -30 degrees draws turned about its middle, its hover line turned with it.
 */
export const Rotated: Story<BoardStoryArgs> = {
  name: "Rotated",
  args: { fixture: "rotation" },
  play: () => turnedTextDrawsTurned("text-turned", -30),
};

/**
 * At 25% the board draws the text itself and no kit card is mounted.
 */
export const Middle: Story<BoardStoryArgs> = {
  name: "Middle zoom",
  args: { zoom: 0.25 },
  play: textDrawnWithoutKitCards,
};

/**
 * Far out, the board draws the text block as a bar in its color and no kit card.
 */
export const FarOut: Story<BoardStoryArgs> = {
  name: "Far out",
  args: { zoom: 0.1 },
  play: textDrawnWithoutKitCards,
};

/**
 * Just under the swap the board draws the text itself.
 */
export const AtThirtyFourPercent: Story<BoardStoryArgs> = {
  name: "At 34%",
  args: { zoom: 0.34 },
  play: () => textDrawnAtTheZoom("text-auto", "Big idea", false),
};

/**
 * Just over the swap the kit's card draws the same words.
 */
export const AtThirtySixPercent: Story<BoardStoryArgs> = {
  name: "At 36%",
  args: { zoom: 0.36 },
  play: () => textDrawnAtTheZoom("text-auto", "Big idea", true),
};

/**
 * Auto width from the bar: a fixed width text block's toggle is off, pressing it makes the block
 * follow its text and pressing it again fixes the width it has (#1743).
 */
export const AutoWidthFromTheBar: Story<BoardStoryArgs> = {
  name: "Auto width from the bar",
  args: { contextUi: true },
  play: () => autoWidthFromTheBar("text-fixed"),
};
