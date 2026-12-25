/**
 * @module
 * The board's stories: the real scene with the app's kit cards, fed by the story harness's
 * fake board (storybook/harness/), at three sizes and two zooms. Each play function performs
 * real pointer and wheel gestures on the canvas and checks what they did from the harness's
 * state, so `deno task storybook:test` proves selecting through the selection commands, dragging,
 * panning, zooming and clearing the selection on every run, in both themes. Story files import
 * only the harness, the one exception the boundary check allows them (tools/boundaries.ts,
 * ADR-0020).
 */
import { fiftyAgentsHoldTheLargeBoard } from "../../../storybook/harness/highlightPlays.ts";
import {
  largeBoardOfAlpha,
  largeBoardOfGroups,
  largeBoardOfKind,
  largeBoardOfMaps,
  largeBoardOfPictures,
  largeBoardOfPins,
  oneGroupOfFiveThousand,
} from "../../../storybook/harness/largeKindPlays.ts";
import { othersSelectOvals } from "../../../storybook/harness/outlinedSelectionPlays.ts";
import {
  blockNearMiddle,
  clickEmptyBoardClearsSelection,
  ctrlWheelZoomsAboutPointer,
  dragCardMovesIt,
  expectCardsDrawnBy,
  middleDragPansCamera,
  pointerLeavesTheBoard,
  selectingThroughCommandsShowsIt,
  settledHarness,
} from "../../../storybook/harness/boardPlays.ts";
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { MAX_GENERATED_BLOCKS } from "../../../storybook/harness/fixtures/baseBoards.ts";
import { panReadsNoDrawing } from "../../../storybook/harness/kindPlays.ts";
import { mixedBoardFitsAndZooms } from "../../../storybook/harness/levelOfDetailPlays.ts";
import { canvasFollowsItsHost } from "../../../storybook/harness/hostSizePlays.ts";
import { exportFramesStayShort } from "../../../storybook/harness/linkExportPlays.ts";
import { visualRowsMeasured } from "../../../storybook/harness/visualRowPlays.ts";
import { railReady } from "../../../storybook/harness/railPlays.ts";
import { onePatchDrawsOneCard } from "../../../storybook/harness/writerPlays.ts";
import { longNoteDrawsWithinBudget } from "../../../storybook/harness/longNotePlays.ts";
import { openingIsStaged } from "../../../storybook/harness/openingPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The stories' title, controls and full-screen layout.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Board",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "small", count: 1_000, zoom: 0 },
  argTypes: {
    fixture: {
      control: "inline-radio",
      options: ["small", "per-kind", "generated"],
    },
    count: {
      control: { type: "range", min: 0, max: MAX_GENERATED_BLOCKS, step: 100 },
    },
    zoom: { control: { type: "range", min: 0, max: 2, step: 0.05 } },
  },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Every gesture the board stories check: selecting through the selection commands, then, on the
 * card nearest the middle of the screen, a drag, then selecting another that the dragged card
 * does not cover.
 */
async function everyGesture(): Promise<void> {
  const id = blockNearMiddle(await settledHarness());
  await selectingThroughCommandsShowsIt();
  await dragCardMovesIt(id);
  await clickEmptyBoardClearsSelection(
    blockNearMiddle(await settledHarness(), id),
  );
  await middleDragPansCamera();
  await ctrlWheelZoomsAboutPointer("in");
}

/**
 * A frame with notes that work things out and stickies, fitted to the screen.
 */
export const SmallBoard: Story<BoardStoryArgs> = {
  name: "Small board",
  args: { fixture: "small" },
  play: async () => {
    await selectingThroughCommandsShowsIt();
    await dragCardMovesIt("sticky-pack");
    await clickEmptyBoardClearsSelection("note-budget");
    await middleDragPansCamera();
    await ctrlWheelZoomsAboutPointer("in");
  },
};

/**
 * A generated board of 1,000 blocks, fitted to the screen.
 */
export const LargeBoard: Story<BoardStoryArgs> = {
  name: "Large board, 1,000 blocks",
  args: { fixture: "generated", count: 1_000 },
  play: everyGesture,
};

/**
 * A generated board of 2,000 blocks in a grid, the most one change glides (#1737): the align probe
 * lines every block up on the left edge from another writer and reads the frames of the glide
 * (`deno task storybook:perf-align`).
 */
export const AlignBoard: Story<BoardStoryArgs> = {
  name: "Board of 2,000 blocks to align",
  args: { fixture: "generated", count: 2_000 },
  play: async () => {
    await settledHarness();
  },
};

/**
 * A generated board of 10,000 blocks, the size the canvas budgets are measured at. The real Solve
 * Engine works a note out as it is typed in the story, in a worker, so the performance probe's
 * keystroke includes what an answer costs the page (#1502).
 */
export const LargestBoard: Story<BoardStoryArgs> = {
  name: "Large board, 10,000 blocks",
  args: { fixture: "generated", count: MAX_GENERATED_BLOCKS, solve: true },
  play: everyGesture,
};

/**
 * The largest board under the lost-connection banner (#1714): the banner sits above the workspace
 * and pushes the board down by its own height, which the performance probe pans and zooms against
 * the largest board's frame rate budget, since the push changes the layout once and the frames
 * after it move by transform alone.
 */
export const LargestPushedBoard: Story<BoardStoryArgs> = {
  name: "Large board, 10,000 blocks, pushed by the connection banner",
  args: { fixture: "generated", count: MAX_GENERATED_BLOCKS, pushed: true },
  play: everyGesture,
};

/**
 * The largest board with every block styled (#213): fills, dashed and dotted borders, sticky
 * colors and 1,000 frames filled at an opacity or with No color (#215), which the performance
 * probe pans and zooms against the same frame rate budget.
 */
export const LargestStyledBoard: Story<BoardStoryArgs> = {
  name: "Large board, 10,000 styled blocks",
  args: { fixture: "generated", count: MAX_GENERATED_BLOCKS, styled: true },
  play: everyGesture,
};

/**
 * The largest board with every fifth block a shape (#53): 2,000 shapes through each of the 30
 * outlines, which the performance probe pans and zooms against the same frame rate budget.
 */
export const LargestShapesBoard: Story<BoardStoryArgs> = {
  name: "Large board, 10,000 blocks, 2,000 shapes",
  args: { fixture: "generated", count: MAX_GENERATED_BLOCKS, shapes: true },
  play: everyGesture,
};

/**
 * The largest shapes board with an agent that has 200 ovals selected (#4274, ADR-0689): each is
 * outlined along its curve in the agent's color, which the performance probe pans and zooms against
 * the shapes board's frame rate budget at a zoom where all 200 are on screen.
 */
export const LargestOutlinedSelectionBoard: Story<BoardStoryArgs> = {
  name: "Large board, an agent's 200 selected ovals",
  args: { fixture: "generated", count: MAX_GENERATED_BLOCKS, selectedOvals: "agent" },
  play: () => othersSelectOvals("agent"),
};

/**
 * The largest shapes board with fifteen people who have 500 ovals selected each (#4274, ADR-0689):
 * more outlines than a frame draws, so the reading of it says where the cost of others' selections
 * ends.
 */
export const LargestCrowdSelectionBoard: Story<BoardStoryArgs> = {
  name: "Large board, fifteen people's 500 selected ovals",
  args: { fixture: "generated", count: MAX_GENERATED_BLOCKS, selectedOvals: "crowd" },
  play: () => othersSelectOvals("crowd"),
};

/**
 * The largest board with every block a shape turned by its own angle (ADR-0104): 10,000 turned
 * blocks, which the performance probe pans and zooms against the same frame rate budget, since a
 * turn is only the transform each is drawn with.
 */
export const LargestTurnedBoard: Story<BoardStoryArgs> = {
  name: "Large board, 10,000 turned shapes",
  args: { fixture: "generated", count: MAX_GENERATED_BLOCKS, turned: true },
  play: everyGesture,
};

/**
 * The largest board with two tags as chips on every block (#1741, K12): 10,000 blocks and 20,000
 * chips, which the performance probe pans and zooms against the same frame rate budget as the largest
 * board, since the chips are rects drawn in each block's own Graphics and moved with it.
 */
export const LargestChippedBoard: Story<BoardStoryArgs> = {
  name: "Large board, 10,000 blocks with two chips each",
  args: { fixture: "generated", count: MAX_GENERATED_BLOCKS, chipped: true },
  play: everyGesture,
};

/**
 * The largest board with 50 agents each holding a block (#1914): 10,000 blocks and 50 outlines
 * with name chips, which the performance probe pans and zooms against the largest board's frame
 * rate budget, since the holds are drawn by the overlay over the board.
 */
export const LargestAgentHoldsBoard: Story<BoardStoryArgs> = {
  name: "Large board, 10,000 blocks, 50 agent holds",
  args: { fixture: "generated", count: MAX_GENERATED_BLOCKS },
  play: async () => {
    await fiftyAgentsHoldTheLargeBoard();
    await everyGesture();
  },
};

/**
 * The largest board with every block a stamp (#1310, ADR-0330): 10,000 stamps through each of the
 * eighteen, which the performance probe pans and zooms against the same frame rate budget as the
 * largest board, since a stamp is a disc and its mark, drawn once and moved by its transform.
 */
export const LargestStampBoard: Story<BoardStoryArgs> = {
  name: "Large board, 10,000 stamps",
  args: { fixture: "generated", count: MAX_GENERATED_BLOCKS, stamps: true },
  play: everyGesture,
};

/**
 * The largest board with every block a sticky (#1544): 10,000 stickies through each of the sixteen
 * colors, which the stickies plugin's drawing draws once the page is composed, panned and zoomed
 * against the same frame rate budget as the largest board.
 */
export const LargestStickyBoard: Story<BoardStoryArgs> = {
  name: "Large board, 10,000 stickies",
  args: { fixture: "generated", count: MAX_GENERATED_BLOCKS, stickies: true },
  play: everyGesture,
};

/**
 * The largest board with every block a text block (#1819): 10,000 headings and lines of text,
 * which the performance probe pans and zooms against the same frame rate budget as the largest
 * board.
 */
export const LargestTextBoard: Story<BoardStoryArgs> = {
  name: "Large board, 10,000 text blocks",
  args: { fixture: "generated", count: MAX_GENERATED_BLOCKS, largeOf: "text" },
  play: everyGesture,
};

/**
 * The largest board with every block a note (#1819): 10,000 notes of three lines each with the
 * answers their lines work out to, against the same budget as the largest board.
 */
export const LargestNoteBoard: Story<BoardStoryArgs> = {
  name: "Large board, 10,000 notes",
  args: { fixture: "generated", count: MAX_GENERATED_BLOCKS, largeOf: "note" },
  play: everyGesture,
};

/**
 * The largest board with every block a frame (#1819): 10,000 titled frames, each with its name
 * drawn above it at one size on screen, against the same budget as the largest board.
 */
export const LargestFrameBoard: Story<BoardStoryArgs> = {
  name: "Large board, 10,000 frames",
  args: { fixture: "generated", count: MAX_GENERATED_BLOCKS, largeOf: "frame" },
  play: () => largeBoardOfKind("frame"),
};

/**
 * The largest board with every block an image (#1819): 10,000 pictures drawn from twenty-four,
 * each with its alt text, against the same budget as the largest board.
 */
export const LargestImageBoard: Story<BoardStoryArgs> = {
  name: "Large board, 10,000 images",
  args: { fixture: "generated", count: MAX_GENERATED_BLOCKS, largeOf: "image" },
  play: () => largeBoardOfPictures("image"),
};

/**
 * The largest board with every block a Mermaid diagram (#1819): 10,000 flowcharts drawn from
 * twelve sources, each drawing made once and shown on every block that holds its source, against
 * the same budget as the largest board.
 */
export const LargestDiagramBoard: Story<BoardStoryArgs> = {
  name: "Large board, 10,000 diagrams",
  args: { fixture: "generated", count: MAX_GENERATED_BLOCKS, largeOf: "diagram" },
  play: () => largeBoardOfPictures("mermaid"),
};

/**
 * The largest board of mind maps (#1819): 100 maps of 100 nodes, 10,000 nodes in all, each branch
 * a curved line from its parent, against the same budget as the largest board.
 */
export const LargestMindMapBoard: Story<BoardStoryArgs> = {
  name: "Large board, 10,000 mind map nodes",
  args: { fixture: "generated", count: MAX_GENERATED_BLOCKS, largeOf: "mindMap" },
  play: () => largeBoardOfMaps("shape"),
};

/**
 * The largest board with a comment pin on every block (#1819): 10,000 notes, each with a thread
 * pinned to it, against the same budget as the largest board. The accessibility check is off here:
 * the pins are one component, checked in the comment stories, and the checker took 75 seconds
 * over 10,000 buttons, which is the test tool's cost and none of the board's.
 */
export const LargestCommentBoard: Story<BoardStoryArgs> = {
  name: "Large board, 10,000 comments",
  args: { fixture: "generated", count: MAX_GENERATED_BLOCKS, largeOf: "comment" },
  parameters: { a11y: { test: "off" } },
  play: () => largeBoardOfPins(),
};

/**
 * The board of comments at 1,000 pins (#2926): the pin layer read beside the largest one, where all
 * the pins stay in view and more than the layer draws one by one, against the same pan and zoom budget.
 */
export const ThousandCommentBoard: Story<BoardStoryArgs> = {
  name: "Board of 1,000 comments",
  args: { fixture: "generated", count: 1_000, largeOf: "comment" },
  parameters: { a11y: { test: "off" } },
  play: () => largeBoardOfPins(1_000),
};

/**
 * The board of comments at 100 pins (#2926), the way a board with a busy review looks.
 */
export const HundredCommentBoard: Story<BoardStoryArgs> = {
  name: "Board of 100 comments",
  args: { fixture: "generated", count: 100, largeOf: "comment" },
  play: () => largeBoardOfPins(100, true),
};

/**
 * The largest board of shapes (#1819): 10,000 shapes through the 21 basic outlines in turn, each
 * holding its outline's name, which the performance probe pans and zooms against
 * `canvas.pan-zoom.shape.fps` (the 2,000 shapes among the mixed blocks keep `canvas.pan-zoom.shapes.fps`).
 */
export const LargestShapeBoard: Story<BoardStoryArgs> = {
  name: "Large board, 10,000 shapes",
  args: { fixture: "generated", count: MAX_GENERATED_BLOCKS, largeOf: "shape" },
  play: () => largeBoardOfKind("shape"),
};

/**
 * The largest board of link cards for web pages (#1819): 10,000 cards, each with room for its
 * picture, against `canvas.pan-zoom.link-card.fps` (the 1,000 card board keeps its own row).
 */
export const LargestLinkCardBoard: Story<BoardStoryArgs> = {
  name: "Large board, 10,000 link cards",
  args: { fixture: "link-page-cards", count: MAX_GENERATED_BLOCKS },
  play: () => largeBoardOfKind("linkCard"),
};

/**
 * The alpha board (#1819): 10,000 blocks of every kind the alpha ships at once, groups of five,
 * text, notes with a comment pin each, stickies, shapes, frames, images, drawings, link cards and
 * board links, against the largest board's own `canvas.pan-zoom.fps`.
 */
export const LargestAlphaBoard: Story<BoardStoryArgs> = {
  name: "Large board, 10,000 blocks of every alpha kind",
  args: { fixture: "generated", count: MAX_GENERATED_BLOCKS, largeOf: "alpha" },
  play: () => largeBoardOfAlpha(),
};

/**
 * The largest board in groups (#1819): 1,667 groups of five blocks, 10,000 blocks in all, the
 * members drawn and moved as one, against the same budget as the largest board.
 */
export const LargestGroupBoard: Story<BoardStoryArgs> = {
  name: "Large board, 10,000 blocks in groups",
  args: { fixture: "generated", count: MAX_GENERATED_BLOCKS, largeOf: "group" },
  play: () => largeBoardOfGroups("group"),
};

/**
 * One group of 5,000 members (#1822): the board the hover reading of `canvas.selection.hover` sweeps
 * the pointer over, with the group's dashed box drawn under it.
 */
export const OneGroupOfFiveThousandBoard: Story<BoardStoryArgs> = {
  name: "Large board, one group of 5,000",
  args: { fixture: "one-group", count: 0 },
  parameters: { a11y: { test: "off" } },
  play: () => oneGroupOfFiveThousand("group"),
};

/**
 * The largest board with every block a board link (#1819): 10,000 cards linking to fifty boards,
 * each drawn with its board's name and preview once the camera is near, against the same budget
 * as the largest board.
 */
export const LargestBoardLinkBoard: Story<BoardStoryArgs> = {
  name: "Large board, 10,000 board links",
  args: { fixture: "link-cards", count: MAX_GENERATED_BLOCKS },
  play: everyGesture,
};

/**
 * The largest board with every block a drawing (#1544): 10,000 freehand waves, every third drawn
 * with the highlighter, which the performance probe pans and zooms against the same frame rate
 * budget as the largest board, since a drawing's outline is worked out once and kept.
 */
export const LargestDrawingBoard: Story<BoardStoryArgs> = {
  name: "Large board, 10,000 drawings",
  args: { fixture: "generated", count: MAX_GENERATED_BLOCKS, drawings: true },
  play: everyGesture,
};

/**
 * The largest board with every second block a later version's placeholder (#1570): 5,000 blocks
 * of a kind this build does not know, each drawn as the read-only placeholder card at its stored
 * place and size, which the performance probe pans and zooms against the same frame rate budget
 * as the largest board.
 */
export const LargestPlaceholderBoard: Story<BoardStoryArgs> = {
  name: "Large board, 10,000 blocks, 5,000 placeholders",
  args: {
    fixture: "generated",
    count: MAX_GENERATED_BLOCKS,
    placeholders: true,
  },
  play: everyGesture,
};

/**
 * The largest board with every fiftieth block a table that points at its dataset (#1670, #1723):
 * 200 pointed tables among 10,000 blocks, each drawn as its skeleton's bars in its stored box at the
 * middle and far levels with nothing loaded, which the performance probe pans and zooms against the
 * same frame rate budget as the largest board.
 */
export const LargestPointedBoard: Story<BoardStoryArgs> = {
  name: "Large board, 10,000 blocks, 200 pointed tables",
  args: { fixture: "generated", count: MAX_GENERATED_BLOCKS, pointed: true },
  play: everyGesture,
};

/**
 * A board of 1,000 board link cards linking to 50 boards (ADR-0072, #417), which the
 * performance probe pans and zooms against the same frame rate budget: far out tiles, at the
 * middle level each card's name and its board's preview, painted at most one a frame.
 */
export const LinkCardsBoard: Story<BoardStoryArgs> = {
  name: "Large board, 1,000 board links",
  args: { fixture: "link-cards", count: 1_000 },
  play: everyGesture,
};

/**
 * A board of 1,000 link cards for web pages, each with room for its picture, which the performance
 * probe pans and zooms against `canvas.pan-zoom.link-cards.fps` (0.31.0 S4).
 */
export const LinkPageCardsBoard: Story<BoardStoryArgs> = {
  name: "Large board, 1,000 link cards",
  args: { fixture: "link-page-cards", count: 1_000 },
  // The probe pans and zooms it itself and reads the frames, so the play only waits for the board.
  play: async () => {
    await settledHarness();
  },
};

/**
 * The 1,000 link cards painted into an image at 4x, a slice a frame, with the page's frames timed:
 * the probe holds the longest to `export.link-cards.frame` (0.31.0 S3).
 */
export const LinkCardsExport: Story<BoardStoryArgs> = {
  name: "Export of 1,000 link cards",
  args: { fixture: "link-page-cards", count: 1_000 },
  play: exportFramesStayShort,
};

/**
 * The 10,000 block board painted into an image at 4x, a slice a frame, with the page's frames timed:
 * the probe holds the longest to `export.board.frame` (#3447, from #1735).
 */
export const LargestBoardExport: Story<BoardStoryArgs> = {
  name: "Export of the 10,000 block board",
  // Two captures of one build differed by about 10 percent of the pixels: the play paints the whole
  // board into an image a slice a frame and ends on whichever frame the machine reaches.
  tags: ["unsteady-picture"],
  args: { fixture: "generated", count: MAX_GENERATED_BLOCKS },
  play: exportFramesStayShort,
};

/**
 * The largest board with the tool rail drawn, for the ghost drag probe (#3444, from #1739): a block
 * is dragged from the rail into the board's edge band, the ghost follows the pointer and the view
 * pans toward the edge, and the lowest frame rate is held to `canvas.pan-zoom.fps`.
 */
export const LargestGhostDragBoard: Story<BoardStoryArgs> = {
  name: "Large board, 10,000 blocks, a block dragged from the rail",
  args: { fixture: "generated", count: MAX_GENERATED_BLOCKS, rail: true },
  play: async () => {
    await settledHarness();
    await railReady();
  },
  // Its picture differed from its own baseline on every run (9.5% light after writing it, 1.45% dark
  // against an older one): the ghost's frame in the drag is not steady, so it is not compared (#1413).
  tags: ["unsteady-picture"],
};

/**
 * The mixed board of 10,000 blocks (#159): 100 frames of stickies, notes of 5 to 30 lines and
 * shapes, with 5,000 connectors, which the performance probe's level of detail scenarios fit,
 * sweep the zoom of and pan.
 */
export const LargestMixedBoard: Story<BoardStoryArgs> = {
  name: "Large board, 10,000 mixed blocks and 5,000 connectors",
  args: { fixture: "generated", count: MAX_GENERATED_BLOCKS, mixed: true },
  play: mixedBoardFitsAndZooms,
};

/**
 * The mixed board of 10,000 blocks with 200 frames clipping what they hold (#134): every area
 * frame narrowed so its last column hangs half over its edge, and an inner clipping frame in each
 * cutting a card in half, which the performance probe pans and zooms.
 */
export const LargestClippedBoard: Story<BoardStoryArgs> = {
  name: "Large board, 10,000 blocks, 200 clipping frames",
  args: {
    fixture: "generated",
    count: MAX_GENERATED_BLOCKS,
    mixed: true,
    clipped: true,
  },
  play: everyGesture,
};

/**
 * The largest board at 50%, its kit cards drawn, where others' changes reach the scene once a
 * frame, merged, as the board controller hands on the core's events (#270): a patch to one card
 * draws that card alone, and twenty writers in one frame are one apply. The performance probe
 * measures it with twenty writers moving blocks every frame.
 */
export const LargestBoardWriters: Story<BoardStoryArgs> = {
  name: "Large board, 10,000 blocks, others writing",
  args: {
    fixture: "generated",
    count: MAX_GENERATED_BLOCKS,
    zoom: 0.5,
    batched: true,
  },
  play: onePatchDrawsOneCard,
};

/**
 * The largest board drawn through drawings that count their use: a 100 frame pan draws no
 * shape, reads no text look and looks up no kind, as everything per kind is resolved once.
 */
export const LargestBoardPan: Story<BoardStoryArgs> = {
  name: "Large board, 10,000 blocks, a pan reads no drawing",
  args: { fixture: "generated", count: MAX_GENERATED_BLOCKS, counted: true },
  play: panReadsNoDrawing,
};

/**
 * The small board at 25% zoom, below the 35% where the kit's cards take over, so the scene
 * draws every card on the GPU.
 */
export const ZoomedOut: Story<BoardStoryArgs> = {
  name: "Zoomed out",
  args: { fixture: "small", zoom: 0.25 },
  play: async () => {
    await expectCardsDrawnBy("scene");
    await dragCardMovesIt("note-days");
    await clickEmptyBoardClearsSelection("note-budget");
    await middleDragPansCamera();
    await ctrlWheelZoomsAboutPointer("out");
    await pointerLeavesTheBoard();
  },
};

/**
 * One note as long as a note may be (#469), a million characters on a card a million units
 * tall, viewed where the scene draws its text and zoomed in and out mid-draw: every frame
 * builds at most a frame's budget of Text objects, and none stalls.
 */
export const LongNote: Story<BoardStoryArgs> = {
  name: "A very long note",
  args: { fixture: "long-note", zoom: 0.32 },
  // Its picture is one of two renders of the dense tiny lines, depending on the stories that ran before it in
  // the same run (issue 3749 holds the fix), so it is kept and never compared.
  tags: ["unsteady-picture"],
  play: longNoteDrawsWithinBudget,
};

/**
 * A mixed board of 1,000 blocks opened the way the app's first load opens one (#160, ADR-0253,
 * ADR-0265): the blocks meeting the opening view at once, tiles for the rest, which follow a slice
 * a frame. The performance probe times it against `canvas.open.page.1k-blocks`.
 */
export const OpeningOneThousand: Story<BoardStoryArgs> = {
  name: "Opening, 1,000 blocks",
  args: {
    fixture: "generated",
    count: 1_000,
    mixed: true,
    zoom: 0.5,
    opening: true,
  },
  play: () => openingIsStaged(1_000),
};

/**
 * The same at 10,000 blocks, the size the canvas budgets are measured at: the probe times the
 * first frame, the last block and the longest frame against the `canvas.open.page.10k-blocks`
 * budgets.
 */
export const OpeningTenThousand: Story<BoardStoryArgs> = {
  name: "Opening, 10,000 blocks",
  args: {
    fixture: "generated",
    count: MAX_GENERATED_BLOCKS,
    mixed: true,
    zoom: 0.5,
    opening: true,
  },
  play: () => openingIsStaged(MAX_GENERATED_BLOCKS),
};

/**
 * The board's element 120 pixels shorter and back with no window resize: the canvas takes each
 * size, so a board opened before its strip mounted is not left at the old height.
 */
export const FollowsItsHost: Story<BoardStoryArgs> = {
  name: "The canvas follows its element's size",
  args: { fixture: "small", count: 0, zoom: 1 },
  play: () => canvasFollowsItsHost(),
};

/**
 * One note, a sticky and a frame read at 25%, 100% and 400% (#3453).
 */
export const VisualRows: Story<BoardStoryArgs> = {
  name: "Visual pass rows at 25%, 100% and 400%",
  args: { fixture: "visual-rows", count: 0, zoom: 1 },
  play: visualRowsMeasured,
};
