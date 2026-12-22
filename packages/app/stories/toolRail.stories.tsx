/**
 * @module
 * The tool rail on its own (#145), run in both themes: the app's slots in the reference
 * whiteboard's order with Undo and Redo under them; a slot's flyout open beside it; More blocks'
 * flyout with New sub board and Link a board, and a pick in it running its own command; a pick
 * shown on its slot; the rail walked by keyboard, Frame's flyout opened, A4 added by Enter and
 * Escape back out; Escape on a slot with its flyout open closing the flyout first; Select switching
 * to Hand; the tooltip's timing; Undo and Redo dimmed until there is a change and naming their
 * step; and a short window where the lowest tools fold into More tools; a locked tool's dot, and a
 * double click that locks the tool (#175); and the sticky slot's color chip in each of its sixteen
 * colors (#1112). The sticky's choices are fixtures until its kind gives them (#150). Story files
 * import only the harness (tools/boundaries.ts, ADR-0020).
 */
import {
  doubleClickLocksTheTool,
  escapeClosesTheFlyoutFirst,
  everyRailGlyphIsReal,
  flyoutBesideItsSlot,
  flyoutLeftOpen,
  lockedToolShowsItsDot,
  moreBlocksLeftOpen,
  moreBlocksRunsItsRow,
  railButton,
  railButtons,
  railByKeyboard,
  railReady,
  selectSwitchesToHand,
  shortWindowFolds,
  tooltipAfterHover,
  tooltipsHideAsTheyShould,
  undoDimmedUntilAChange,
} from "../../../storybook/harness/railPlays.ts";
import { enterOnTheRailAdds } from "../../../storybook/harness/railKeyboardPlays.ts";
import {
  bubbleClosesWhenTheStepRunsOut,
  bubbleShowsUnderReducedMotion,
  offButtonsStayStillUnderAHeldKey,
  undoAndRedoNameTheirStep,
} from "../../../storybook/harness/railHistoryPlays.ts";
import {
  otherGlyphsKeepTheirInk,
  stickyChipReadsInEveryColor,
} from "../../../storybook/harness/railTintPlays.ts";
import {
  aNewFlyoutReplacesALeavingOne,
  armedToolSlides,
  flyoutEntersAndLeaves,
  railGlidesWhenUnpinned,
  stickyChipSitsInTheCorner,
  stickySwatchesAreSquares,
  swatchNamesItsColor,
  tooltipIsReferenceBubble,
} from "../../../storybook/harness/railMotionPlays.ts";
import { RailStory, type RailStoryArgs } from "../../../storybook/harness/railStory.tsx";
import { expectEqual } from "../../../storybook/harness/assertions.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The app's rail, Select in use, nothing to undo.
 */
const meta: StoryMeta<RailStoryArgs> = {
  title: "Board/ToolRail",
  render: (args) => <RailStory {...args} />,
  args: {
    slots: "app",
    height: 0,
    undo: 0,
    redo: 0,
    tool: "select",
    flyout: "",
  },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A fresh rail in the reference whiteboard's order (fiveStars 02): Select, Sticky note, Text,
 * Shapes and lines, Pen, Frame and Comment; Undo and Redo under. Every other tool waits in the More
 * tools panel.
 */
export const Default: Story<RailStoryArgs> = {
  name: "Default",
  play: async () => {
    await railReady();
    const slots = railButtons().map((button) => button.dataset["tool"]);
    expectEqual(
      slots.join(" "),
      "select sticky textBlock shape stroke frame comment",
      "the seven tools a fresh rail pins, in the reference whiteboard's order",
    );
    expectEqual(
      railButton("select").getAttribute("aria-pressed"),
      "true",
      "Select in use",
    );
    expectEqual(
      railButton("sticky").getAttribute("aria-keyshortcuts"),
      "N Shift+F10 ContextMenu",
      "the sticky's N, and the keys of its menu",
    );
  },
};

/**
 * Every tool pinned from the More tools panel: the app's slots in the reference whiteboard's order,
 * then Note and the rest, then More blocks (New sub board and Link a board).
 */
export const EveryToolPinned: Story<RailStoryArgs> = {
  name: "Every tool pinned",
  args: { layout: "full" },
  play: async () => {
    await railReady();
    const slots = railButtons().map((button) => button.dataset["tool"]);
    expectEqual(
      slots.join(" "),
      "select sticky textBlock shape stroke frame comment note stamp table mermaid more",
      "the slots in the reference whiteboard's order",
    );
    expectEqual(
      railButton("note").getAttribute("aria-keyshortcuts"),
      "D Shift+F10 ContextMenu",
      "the note's D, and the keys of its menu",
    );
  },
};

/**
 * Shapes and lines on Rectangle and every flyout opened in turn: no glyph on the rail or in a
 * flyout is the kit's dashed unknown square (#1836). It ends with the Pen strip open.
 */
export const EveryGlyphIsReal: Story<RailStoryArgs> = {
  name: "Every glyph is real",
  args: { layout: "full", tool: "shape" },
  play: everyRailGlyphIsReal,
};

/**
 * The frame's flyout open beside its slot, closed by a press outside.
 */
export const FlyoutOpen: Story<RailStoryArgs> = {
  name: "Flyout open",
  // Its picture is taken while the flyout's enter (duration-slow) may still be running, so it
  // varies by how fast the machine draws (#1322, ADR-0020); "Flyout at rest" holds the settled one.
  tags: ["unsteady-picture"],
  args: { slots: "with-choices", tool: "frame", flyout: "frame" },
  play: () => flyoutBesideItsSlot("frame"),
};

/**
 * The frame's flyout open beside its slot and left open, as a person sees it.
 */
export const FlyoutAtRest: Story<RailStoryArgs> = {
  name: "Flyout at rest",
  args: { slots: "with-choices", tool: "frame", flyout: "frame" },
  play: () => flyoutLeftOpen("frame"),
};

/**
 * The Shapes and lines flyout open beside its slot and left open: three groups, 240 wide, Block
 * arrow and the lines, the four outlines, then More shapes (parity/rail/shapes.md).
 */
export const ShapesFlyoutAtRest: Story<RailStoryArgs> = {
  name: "Shapes flyout at rest",
  args: { slots: "app", tool: "shape", flyout: "shape" },
  play: () => flyoutLeftOpen("shape"),
};

/**
 * The Pen's flyout open beside its slot and left open: a strip 48 wide of the pen, the highlighter,
 * Smart drawing, the eraser, the precision eraser and the lasso, then three preset dots
 * (ADR-0469, parity/rail/pen.md).
 */
export const PenStripAtRest: Story<RailStoryArgs> = {
  name: "Pen strip at rest",
  args: { slots: "app", tool: "stroke", flyout: "stroke" },
  play: () => flyoutLeftOpen("stroke"),
};

/**
 * More blocks' flyout open beside its slot: New sub board and Link a board (ADR-0072).
 */
export const MoreBlocksOpen: Story<RailStoryArgs> = {
  name: "More blocks open",
  args: { flyout: "more", layout: "full" },
  play: moreBlocksLeftOpen,
};

/**
 * A press on More blocks opens its flyout and runs nothing; Link a board runs its own command.
 */
export const MoreBlocksPick: Story<RailStoryArgs> = {
  name: "More blocks pick",
  args: { layout: "full" },
  play: moreBlocksRunsItsRow,
};

/**
 * The rail by keyboard: Frame's flyout opened, A4 added at the middle of the view by Enter, Escape back out.
 */
export const VariantChosen: Story<RailStoryArgs> = {
  name: "Variant chosen by keyboard",
  args: { slots: "with-choices" },
  play: railByKeyboard,
};

/**
 * Enter on the sticky's slot adds a sticky at the middle of the view by `app.board.add` with no
 * point and gives the board the keyboard; Space on it, and Enter on Select, press the slot as
 * before (#1739).
 */
export const EnterAddsABlock: Story<RailStoryArgs> = {
  name: "Enter on a tool adds its block",
  play: enterOnTheRailAdds,
};

/**
 * Frame's flyout open from a press with the keyboard on its slot: the first Escape closes the
 * flyout and keeps the keyboard on the slot, the second gives it to the board (fiveStars 09).
 */
export const EscapeClosesTheFlyoutFirst: Story<RailStoryArgs> = {
  name: "Escape closes the flyout first",
  args: { slots: "with-choices", tool: "frame", flyout: "frame" },
  play: escapeClosesTheFlyoutFirst,
};

/**
 * A press on Select while Select is in use switches to Hand, and back.
 */
export const SelectAndHand: Story<RailStoryArgs> = {
  name: "Select and Hand",
  play: selectSwitchesToHand,
};

/**
 * The tooltip after 320 ms of hover (`duration-tooltip-delay`), the next one at once.
 */
export const Tooltip: Story<RailStoryArgs> = {
  name: "Tooltip",
  play: tooltipAfterHover,
};

/**
 * Undo and Redo dimmed with nothing to undo or redo.
 */
export const UndoDisabled: Story<RailStoryArgs> = {
  name: "Undo disabled",
  play: undoDimmedUntilAChange,
};

/**
 * Undo and Redo name the step they would take ("Undo Move 3 blocks") and, while off, why
 * ("Nothing to undo"), as the button's name and its tooltip (design specification 4.11.1, #1715).
 */
export const UndoNamesItsStep: Story<RailStoryArgs> = {
  name: "Undo names its step",
  play: undoAndRedoNameTheirStep,
};

/**
 * A focused Undo that turns off, its last step taken, closes its bubble.
 */
export const UndoBubbleClosesWhenOff: Story<RailStoryArgs> = {
  name: "Undo's bubble closes when it turns off",
  play: bubbleClosesWhenTheStepRunsOut,
};

/**
 * An off Undo and Redo stay still under a held Enter or Space; an on Redo runs.
 */
export const UndoOffStaysStill: Story<RailStoryArgs> = {
  name: "Off Undo and Redo stay still under a held key",
  play: offButtonsStayStillUnderAHeldKey,
};

/**
 * Under reduced motion the bubble shows and runs no animation.
 */
export const UndoBubbleReducedMotion: Story<RailStoryArgs> = {
  name: "Undo's bubble, reduced motion",
  play: bubbleShowsUnderReducedMotion,
};

/**
 * A window 360 pixels tall, the app's least: nothing scrolls, the lowest tools fold into More
 * tools, its tools still 44 apart (fiveStars 02).
 */
export const ShortWindow: Story<RailStoryArgs> = {
  name: "Short window",
  args: { slots: "with-choices", height: 360, layout: "full" },
  play: shortWindowFolds,
};

/**
 * The sticky tool locked (#175): a dot at its slot's bottom right corner.
 */
export const ToolLocked: Story<RailStoryArgs> = {
  name: "Tool locked",
  args: { tool: "sticky", locked: true },
  play: lockedToolShowsItsDot,
};

/**
 * A double click on the sticky's slot locks the tool, and a press on it again unlocks it (#175).
 */
export const DoubleClickLocks: Story<RailStoryArgs> = {
  name: "Double click locks",
  play: doubleClickLocksTheTool,
};

/**
 * The sticky slot read in each of the sixteen colors: its glyph reaches 3:1 on the rail and it draws
 * no color chip (#1112, parity/rail/sticky.md). The picture is the slot left on Pink.
 */
export const StickyColorChip: Story<RailStoryArgs> = {
  name: "Sticky color chip",
  play: stickyChipReadsInEveryColor,
};

/**
 * The sticky tool in use: no other slot's glyph takes the sticky's color (#1112).
 */
export const StickyToolInUse: Story<RailStoryArgs> = {
  name: "Sticky tool in use",
  args: { tool: "sticky" },
  play: otherGlyphsKeepTheirInk,
};

/**
 * Frame's flyout enters from the rail and, closed by Escape, leaves toward it before it goes,
 * taking no press while it leaves (fiveStars 02).
 */
export const FlyoutEntersAndLeaves: Story<RailStoryArgs> = {
  name: "Flyout enters and leaves",
  args: { slots: "with-choices" },
  play: flyoutEntersAndLeaves,
};

/**
 * A flyout opened while another leaves replaces it at once.
 */
export const FlyoutReplacesALeavingOne: Story<RailStoryArgs> = {
  name: "Flyout replaces a leaving one",
  args: { slots: "with-choices" },
  play: aNewFlyoutReplacesALeavingOne,
};

/**
 * The tooltip's rules: gone a frame after the pointer leaves, none over the flyout its slot
 * opened, and Escape hides one a key opened while the keyboard stays on its slot (design 4.6).
 */
export const TooltipHides: Story<RailStoryArgs> = {
  name: "Tooltip hides",
  play: tooltipsHideAsTheyShould,
};

/**
 * Select's tooltip left shown: the reference whiteboard's dark bubble with its arrow, 14 px at 400
 * (fiveStars 02).
 */
export const TooltipShown: Story<RailStoryArgs> = {
  name: "Tooltip shown",
  play: tooltipIsReferenceBubble,
};

/**
 * The Sticky note flyout open: its colors as 50 px squares, two to a row (ADR-0461), and Bulk mode whole beneath them (#2315).
 */
export const StickySwatches: Story<RailStoryArgs> = {
  name: "Sticky swatches",
  args: { tool: "sticky", flyout: "sticky" },
  play: stickySwatchesAreSquares,
};

/**
 * Each swatch of the Sticky note flyout names its color in a bubble above it, hidden at rest and not
 * clipped by the flyout.
 */
export const StickySwatchTooltips: Story<RailStoryArgs> = {
  name: "Sticky swatch tooltips",
  args: { tool: "sticky", flyout: "sticky" },
  play: swatchNamesItsColor,
};

/**
 * The sticky slot draws no chip in its corner, as the reference whiteboard's button has no color dot (parity/rail/sticky.md).
 */
export const StickyChipInTheCorner: Story<RailStoryArgs> = {
  name: "Sticky chip in the corner",
  play: stickyChipSitsInTheCorner,
};

/**
 * Unpinning Frame: the rail stays centered and glides to its new place (fiveStars 02).
 */
export const GlidesWhenUnpinned: Story<RailStoryArgs> = {
  name: "Glides when a tool is unpinned",
  play: railGlidesWhenUnpinned,
};

/**
 * The armed tool: one indicator under the glyph that slides from Select to the third slot
 * (fiveStars 02).
 */
export const ArmedToolSlides: Story<RailStoryArgs> = {
  name: "Armed tool slides",
  play: armedToolSlides,
};
