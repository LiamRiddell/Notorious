/**
 * @module
 * The selection's stories, in both themes: one block of each kind selected with the handles its
 * kind's resize rule offers; how the selection and the hover are drawn (#99: a line on the edge,
 * round handles, one box around many, nothing mid-move, no handles on a block too small on
 * screen); others' moving cursors leaving the overlay alone with every block selected (#1312);
 * every selected, hovered and edited thing in the selection blue (#93); the selection
 * tokens read from the page, the kit's own (#1176); selecting a frame
 * by its name or border, never by its empty inside (#174); filtering a mixed selection down to
 * one kind (#56); a long press's precise marquee (#162); the size read under the box while
 * resizing (#72); Scale to original size from the menu (#78); and the overlay's motion from the
 * tokens, a handle growing under the pointer and the hover line fading, with their reduced
 * motion forms (#1724). Story files import only the
 * harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  borderTakesTheFrameAtEveryZoom,
  frameTakenByItsNameNotItsInside,
  marqueeInsideAFrame,
  selectedFrameDragsByItsInside,
} from "../../../storybook/harness/frameSelectionPlays.ts";
import {
  eachOfferedHandleResizes,
  selectedBlockShowsItsHandles,
} from "../../../storybook/harness/kindPlays.ts";
import {
  everySelectionColorIsBlue,
  hoverDrawsOnlyTheOverlay,
  hoverOutlines,
  manyBlocksDrawnWithOneBox,
  oneBlockDrawnOnItsEdge,
  peerCursorsLeaveTheOverlay,
  selectionHiddenMidDrag,
  selectionTokensAreTheKits,
  tinyBlockOnlyMoves,
  undoTheDragAndLetGo,
} from "../../../storybook/harness/selectionPlays.ts";
import { filterMixedSelection } from "../../../storybook/harness/selectionFilterPlays.ts";
import {
  longPressSelectsPrecisely,
  preciseSelectionMarqueeHeldMidDrag,
} from "../../../storybook/harness/preciseMarqueePlays.ts";
import { sizeReadoutWhileResizing } from "../../../storybook/harness/sizeReadoutPlays.ts";
import { originalSizeFromTheMenu } from "../../../storybook/harness/originalSizePlays.ts";
import {
  handleGrowsOnHover,
  handleKeepsItsSizeUnderReducedMotion,
  hoverLineAtOnceUnderReducedMotion,
  hoverLineFades,
} from "../../../storybook/harness/overlayMotionPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The stories' title and full-screen layout.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Selection",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "per-kind", count: 0, zoom: 0 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * One block of a kind selected with the handles its kind offers, each of which resizes it. A
 * story per kind, since each handle is a drag of its own.
 */
function perKind(id: string, name: string): Story<BoardStoryArgs> {
  return {
    name,
    play: async () => {
      await selectedBlockShowsItsHandles(id);
      await eachOfferedHandleResizes(id);
    },
  };
}

/**
 * A note selected, with the handles a note offers.
 */
export const PerKindNote: Story<BoardStoryArgs> = {
  ...perKind("kind-note", "Per kind, note"),
};

/**
 * A sticky selected, with the handles a sticky offers.
 */
export const PerKindSticky: Story<BoardStoryArgs> = perKind("kind-sticky", "Per kind, sticky");

/**
 * A frame selected, with the handles a frame offers.
 */
export const PerKindFrame: Story<BoardStoryArgs> = {
  ...perKind("kind-frame", "Per kind, frame"),
};

/**
 * One block selected: a one pixel line in the selection blue on its edge and its kind's round
 * handles on the line; hidden while it moves, only the box line while it is resized.
 */
export const Single: Story<BoardStoryArgs> = {
  name: "Single",
  tags: ["pixel-ratios"],
  play: async () => {
    for (const id of ["kind-note", "kind-sticky", "kind-frame"]) await oneBlockDrawnOnItsEdge(id);
    const before = await selectionHiddenMidDrag("kind-sticky");
    // The picture shows the sticky selected where it was, not left over the frame.
    await undoTheDragAndLetGo("kind-sticky", before);
  },
};

/**
 * Two and three blocks selected: a line on each, one box around them, and its corners only.
 */
export const Many: Story<BoardStoryArgs> = {
  name: "Many",
  play: async () => {
    await manyBlocksDrawnWithOneBox(["kind-note", "kind-sticky"]);
    // The last selection stays for the picture: all three, the box round them.
    await manyBlocksDrawnWithOneBox(["kind-note", "kind-sticky", "kind-frame"], {
      keepSelected: true,
    });
  },
};

/**
 * A sticky 12 pixels across on screen: no handles, and a drag moves it.
 */
export const Tiny: Story<BoardStoryArgs> = {
  name: "Tiny",
  args: { fixture: "single", kind: "sticky" },
  play: () => tinyBlockOnlyMoves("kind-sticky"),
};

/**
 * The hover: a card one pixel in the selection blue, a frame's name two pixels with the name
 * blue, no outline on a sticky (ADR-0442), nothing extra on a selected card, and a card someone
 * else holds in their color.
 */
export const Hover: Story<BoardStoryArgs> = {
  name: "Hover",
  play: () => hoverOutlines("kind-note", "kind-frame", "kind-sticky"),
};

/**
 * A board of 10,000 blocks with 200 selected: the same selection again draws nothing, and a
 * hover draws only the overlay, never the board or its cards.
 */
export const HoverAtScale: Story<BoardStoryArgs> = {
  name: "Hover at 10,000 blocks, 200 selected",
  args: { fixture: "generated", count: 10_000 },
  play: hoverDrawsOnlyTheOverlay,
};

/**
 * A board of 10,000 blocks with every block selected (#1312), close enough that hundreds are
 * outlined: fifteen others' cursors moving every frame draw their own layer and leave the overlay
 * as it was, while one of them selecting a block draws it again.
 */
export const PeersOverEverySelected: Story<BoardStoryArgs> = {
  name: "Cursors over 10,000 blocks, all selected",
  args: { fixture: "generated", count: 10_000 },
  play: peerCursorsLeaveTheOverlay,
};

/**
 * Every selected, hovered and edited thing in the selection blue, read from the page: a selected
 * note, sticky and frame, a hovered card and frame name, a note being edited, and the active
 * tool on the tool rail.
 */
export const Colors: Story<BoardStoryArgs> = {
  name: "Colors",
  args: { fixture: "per-kind", rail: true },
  play: everySelectionColorIsBlue,
};

/**
 * The selection tokens read from the page are the kit's (#1176): the blue, the ink on it, its
 * soft ground and the focus ring, with a label on the blue at 4.5:1 and a focus ring on the
 * current sidebar row at 3:1. The measures of a line's marks, label and flow are the kit's too
 * (#1831).
 */
export const KitTokens: Story<BoardStoryArgs> = {
  name: "Kit tokens",
  args: { fixture: "per-kind" },
  play: selectionTokensAreTheKits,
};

/**
 * Two frames: a click on a frame's name selects it, a click on the empty inside of one holding
 * stickies does not, a click inside the one holding nothing does; a drag inside the first draws
 * a marquee that takes the stickies it touches; selected, a frame moves by its inside.
 */
export const Frames: Story<BoardStoryArgs> = {
  name: "Frames",
  args: { fixture: "frames" },
  play: async () => {
    await frameTakenByItsNameNotItsInside();
    await marqueeInsideAFrame();
    await selectedFrameDragsByItsInside();
  },
};

/**
 * A frame's border takes a press within 6 screen pixels at 25%, 100% and 400%.
 */
export const FrameBorder: Story<BoardStoryArgs> = {
  name: "Frame border at 25, 100 and 400%",
  args: { fixture: "frames" },
  play: borderTakesTheFrameAtEveryZoom,
};

/**
 * The small board's frame and everything in it taken by a marquee, then filtered down to its
 * stickies from the toolbar's Filter, with a count per kind (#56).
 */
export const Filter: Story<BoardStoryArgs> = {
  name: "Filter",
  args: { fixture: "small", zoom: 0, contextUi: true },
  play: filterMixedSelection,
};

/**
 * A long press on the small board's frame, then a drag round its two stickies: the dashed precise
 * marquee takes only them, the same as `board.selection.area` with `precise` (#162).
 */
export const PreciseMarquee: Story<BoardStoryArgs> = {
  name: "Precise marquee",
  args: { fixture: "small", zoom: 0 },
  play: longPressSelectsPrecisely,
};

/**
 * With Precise selection on, a marquee dragged round the small board's two stickies and held before
 * the release: stroked dashed, taking only the blocks it covers at least 90 percent (#3292, #2965).
 */
export const PreciseSelectionMarqueeMidDrag: Story<BoardStoryArgs> = {
  name: "Precise selection marquee, mid-drag",
  args: { fixture: "small", zoom: 0 },
  play: preciseSelectionMarqueeHeldMidDrag,
};

/**
 * The frame resized by its corner, its width and height read in a pill under it (#72).
 */
export const SizeReadout: Story<BoardStoryArgs> = {
  name: "Size readout",
  play: sizeReadoutWhileResizing,
};

/**
 * A shape made larger, set back to its default size from its Reset size row, the row then dimmed
 * (#78). A sticky's menu has no such row (ADR-0417 N1).
 */
export const OriginalSize: Story<BoardStoryArgs> = {
  name: "Original size",
  args: { fixture: "basic-shapes", zoom: 0.7, contextUi: true },
  play: originalSizeFromTheMenu,
};

/**
 * A selected sticky's handle grows under the pointer to `handle-size-hover` with its edge in the
 * selection blue, drawn in the kit's `selection-handle` (#1724, 4.13).
 */
export const HandleGrows: Story<BoardStoryArgs> = {
  name: "Handle grows on hover",
  play: () => handleGrowsOnHover("kind-sticky"),
};

/**
 * With reduced motion the handle under the pointer turns blue and keeps its size.
 */
export const HandleReducedMotion: Story<BoardStoryArgs> = {
  name: "Handle under reduced motion",
  play: () => handleKeepsItsSizeUnderReducedMotion("kind-sticky"),
};

/**
 * The hover line fades in and out over `duration-fast` (#1724, 4.17).
 */
export const HoverFades: Story<BoardStoryArgs> = {
  name: "Hover line fades",
  play: () => hoverLineFades("kind-note"),
};

/**
 * With reduced motion the hover line shows at once.
 */
export const HoverReducedMotion: Story<BoardStoryArgs> = {
  name: "Hover under reduced motion",
  play: () => hoverLineAtOnceUnderReducedMotion("kind-note"),
};
