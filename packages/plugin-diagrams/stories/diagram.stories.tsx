/**
 * @module
 * Mermaid diagrams (#1263, ADR-0334), in both themes, drawn by the real Mermaid behind the diagram
 * interface: a flowchart, a sequence and a state diagram fitted in their cards, one whose source
 * Mermaid cannot read saying so with its line, and one whose script-shaped labels stay text; and
 * a diagram's right-click rows, with Export as SVG opening the export dialog on SVG; and its
 * source edited where it sits (#1412): the drawing following the typing, a problem said by line
 * and column with the last good drawing kept, the editor in the diagram's own bounds (#1540), a
 * diagram edited far out, and the hostile paths
 * (directives, `javascript:` links, a paste of megabytes, someone else typing, a refused change).
 * Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { headerSizeAtThreeZooms } from "../../../storybook/harness/headerSizePlays.ts";
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { blockHeaderIsScreenSized } from "../../../storybook/harness/blockHeaderPlays.ts";
import {
  diagramBarOffered,
  diagramExported,
  diagramsDrawn,
  startersPlaceTheirSource,
} from "../../../storybook/harness/mermaidPlays.ts";
import { diagramStateShown } from "../../../storybook/harness/mermaidStatePlays.ts";
import {
  editedFarOut,
  editorInItsBounds,
  editorShowsProblem,
  hostileDirectives,
  hostileSizesAndWriters,
  problemsByLine,
  refusedTypingKept,
  sourceEditedInPlace,
} from "../../../storybook/harness/mermaidEditPlays.ts";
import { editedAtTheRail } from "../../../storybook/harness/readingZoomPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The board of diagrams with the rail, the context toolbar and the menu drawn, at 100%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/Mermaid diagram",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "diagrams", count: 0, zoom: 1, rail: true, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Every diagram drawn, the broken one refused by its line, no label run.
 */
export const Drawn: Story<BoardStoryArgs> = {
  name: "Diagrams drawn",
  play: diagramsDrawn,
};

/**
 * Export as SVG from a diagram's right-click menu.
 */
export const Exported: Story<BoardStoryArgs> = {
  name: "Exported from its menu",
  play: diagramExported,
};

/**
 * The bar of a selected diagram: Edit source, Export and Fold, which folds it to its strip.
 */
export const BarOffered: Story<BoardStoryArgs> = {
  name: "Bar and Fold",
  play: diagramBarOffered,
};

/**
 * The rail's Mermaid slot lists eight starters; Sequence chosen places its source on a click.
 */
export const StartersOffered: Story<BoardStoryArgs> = {
  name: "Starters flyout",
  play: startersPlaceTheirSource,
};

/**
 * Enter opens the source beside its drawing, which follows the typing; one undo takes it back.
 */
export const EditedInPlace: Story<BoardStoryArgs> = {
  name: "Source edited in place",
  play: sourceEditedInPlace,
};

/**
 * A line Mermaid cannot read, said with its line and column, the last good drawing kept.
 */
export const ProblemsByLine: Story<BoardStoryArgs> = {
  name: "Problems by line and column",
  play: problemsByLine,
};

/**
 * The editor open on a source with a problem: the source, the dimmed last good drawing, the words.
 */
export const EditorWithProblem: Story<BoardStoryArgs> = {
  name: "Editor showing a problem",
  play: editorShowsProblem,
};

/**
 * The editor in the diagram's own bounds, the selection outline its edge at every zoom, and the
 * source pane marked while it holds the keyboard (#1540).
 */
export const EditorInItsBounds: Story<BoardStoryArgs> = {
  name: "Editor in its bounds",
  play: editorInItsBounds,
};

/**
 * Far out, a double click zooms in to edit the source.
 */
export const EditedFarOut: Story<BoardStoryArgs> = {
  name: "Edited far out",
  play: editedFarOut,
};

/**
 * Far out with the diagram half under the tool rail: the zoom to read keeps the editor clear of
 * the rail (#1577).
 */
export const EditedAtTheRail: Story<BoardStoryArgs> = {
  name: "Edited at the rail",
  play: editedAtTheRail,
};

/**
 * Directives that try to loosen Mermaid or reach outside, and `javascript:` click links.
 */
export const HostileDirectives: Story<BoardStoryArgs> = {
  name: "Hostile directives and links",
  play: hostileDirectives,
};

/**
 * A paste of megabytes, someone else typing mid-edit, a diagram slow to lay out.
 */
export const HostileSizes: Story<BoardStoryArgs> = {
  name: "Huge pastes, other writers, slow layouts",
  play: hostileSizesAndWriters,
};

/**
 * Typing the board refuses is kept and offered back.
 */
export const RefusedKept: Story<BoardStoryArgs> = {
  name: "Refused typing kept",
  play: refusedTypingKept,
};

/**
 * The diagram's header above its card at 100%: the workflow icon and its type, 32 pixels high and
 * 8 above the card, where it had none before.
 */
export const HeaderAtHundredPercent: Story<BoardStoryArgs> = {
  name: "Header at 100%",
  play: () => blockHeaderIsScreenSized("diagram-flow", "Flowchart"),
};

/**
 * Just under the 35% level of detail swap, the header the same 32 pixels on screen.
 */
export const HeaderAtThirtyFourPercent: Story<BoardStoryArgs> = {
  name: "Header at 34%",
  args: { zoom: 0.34 },
  play: () => blockHeaderIsScreenSized("diagram-flow", "Flowchart"),
};

/**
 * Just over the swap: the header has not moved or changed.
 */
export const HeaderAtThirtySixPercent: Story<BoardStoryArgs> = {
  name: "Header at 36%",
  args: { zoom: 0.36 },
  play: () => blockHeaderIsScreenSized("diagram-flow", "Flowchart"),
};

/**
 * The header and the card in each state at 25%, 100% and 400% (#1904), in both themes: the header
 * the one pill 32 pixels high, its start on the card's within a pixel, and the card saying its
 * state, which the skeleton is while it is first drawn.
 */

/**
 * A titled diagram at 25%.
 */
export const StateTitledTwentyFive: Story<BoardStoryArgs> = {
  name: "Titled at 25%",
  args: { fixture: "diagram-states", zoom: 0.25, focus: "diagram-titled" },
  play: () => diagramStateShown("diagram-titled", "Checkout flow", "ready"),
};

/**
 * A titled diagram at 100%.
 */
export const StateTitledHundred: Story<BoardStoryArgs> = {
  name: "Titled at 100%",
  args: { fixture: "diagram-states", zoom: 1, focus: "diagram-titled" },
  play: () => diagramStateShown("diagram-titled", "Checkout flow", "ready"),
};

/**
 * A titled diagram at 400%.
 */
export const StateTitledFourHundred: Story<BoardStoryArgs> = {
  name: "Titled at 400%",
  args: { fixture: "diagram-states", zoom: 4, focus: "diagram-titled" },
  play: () => diagramStateShown("diagram-titled", "Checkout flow", "ready"),
};

/**
 * An untitled diagram, named by its type at 25%.
 */
export const StateUntitledTwentyFive: Story<BoardStoryArgs> = {
  name: "Untitled at 25%",
  args: { fixture: "diagram-states", zoom: 0.25, focus: "diagram-untitled" },
  play: () => diagramStateShown("diagram-untitled", "Flowchart", "ready"),
};

/**
 * An untitled diagram, named by its type at 100%.
 */
export const StateUntitledHundred: Story<BoardStoryArgs> = {
  name: "Untitled at 100%",
  args: { fixture: "diagram-states", zoom: 1, focus: "diagram-untitled" },
  play: () => diagramStateShown("diagram-untitled", "Flowchart", "ready"),
};

/**
 * An untitled diagram, named by its type at 400%.
 */
export const StateUntitledFourHundred: Story<BoardStoryArgs> = {
  name: "Untitled at 400%",
  args: { fixture: "diagram-states", zoom: 4, focus: "diagram-untitled" },
  play: () => diagramStateShown("diagram-untitled", "Flowchart", "ready"),
};

/**
 * A diagram in its first draw, showing the skeleton at 25%.
 */
export const StateDrawingTwentyFive: Story<BoardStoryArgs> = {
  name: "Drawing at 25%",
  args: { fixture: "diagram-states", zoom: 0.25, focus: "diagram-loading" },
  play: () => diagramStateShown("diagram-loading", "Flowchart", "loading"),
};

/**
 * A diagram in its first draw, showing the skeleton at 100%.
 */
export const StateDrawingHundred: Story<BoardStoryArgs> = {
  name: "Drawing at 100%",
  args: { fixture: "diagram-states", zoom: 1, focus: "diagram-loading" },
  play: () => diagramStateShown("diagram-loading", "Flowchart", "loading"),
};

/**
 * A diagram in its first draw, showing the skeleton at 400%.
 */
export const StateDrawingFourHundred: Story<BoardStoryArgs> = {
  name: "Drawing at 400%",
  args: { fixture: "diagram-states", zoom: 4, focus: "diagram-loading" },
  play: () => diagramStateShown("diagram-loading", "Flowchart", "loading"),
};

/**
 * A diagram whose source cannot be drawn now, keeping its last drawing at 25%.
 */
export const StateStaleTwentyFive: Story<BoardStoryArgs> = {
  name: "Stale at 25%",
  args: { fixture: "diagram-states-settled", zoom: 0.25, focus: "diagram-stale" },
  play: () => diagramStateShown("diagram-stale", "Flowchart", "stale"),
};

/**
 * A diagram whose source cannot be drawn now, keeping its last drawing at 100%.
 */
export const StateStaleHundred: Story<BoardStoryArgs> = {
  name: "Stale at 100%",
  args: { fixture: "diagram-states-settled", zoom: 1, focus: "diagram-stale" },
  play: () => diagramStateShown("diagram-stale", "Flowchart", "stale"),
};

/**
 * A diagram whose source cannot be drawn now, keeping its last drawing at 400%.
 */
export const StateStaleFourHundred: Story<BoardStoryArgs> = {
  name: "Stale at 400%",
  args: { fixture: "diagram-states-settled", zoom: 4, focus: "diagram-stale" },
  play: () => diagramStateShown("diagram-stale", "Flowchart", "stale"),
};

/**
 * A diagram that cannot be drawn at 25%.
 */
export const StateFailedTwentyFive: Story<BoardStoryArgs> = {
  name: "Failed at 25%",
  args: { fixture: "diagram-states-settled", zoom: 0.25, focus: "diagram-failed" },
  play: () => diagramStateShown("diagram-failed", "Flowchart", "failed"),
};

/**
 * A diagram that cannot be drawn at 100%.
 */
export const StateFailedHundred: Story<BoardStoryArgs> = {
  name: "Failed at 100%",
  args: { fixture: "diagram-states-settled", zoom: 1, focus: "diagram-failed" },
  play: () => diagramStateShown("diagram-failed", "Flowchart", "failed"),
};

/**
 * A diagram that cannot be drawn at 400%.
 */
export const StateFailedFourHundred: Story<BoardStoryArgs> = {
  name: "Failed at 400%",
  args: { fixture: "diagram-states-settled", zoom: 4, focus: "diagram-failed" },
  play: () => diagramStateShown("diagram-failed", "Flowchart", "failed"),
};

/**
 * The diagram's header at 25%, 100% and 400%: 32 pixels high, 14 pixel type, 8 above the card.
 */
export const HeaderAtThreeZooms: Story<BoardStoryArgs> = {
  name: "Header at 25%, 100% and 400%",
  play: () => headerSizeAtThreeZooms("diagram-flow"),
};
