/// <reference lib="dom" />
/**
 * @module
 * The board story's one component: picks the fixture from the story's arguments (the small
 * board, one block of each kind or of one kind, or a generated board of `count` blocks), keeps it while the arguments stay the same,
 * and draws it in the harness at the zoom asked for, or fitted to the screen.
 */
import type { RecipeFixture } from "./recipeFixtures.ts";
import { longShapeTextBoard, shapeTextBoard } from "./shapeTextFixture.ts";
import { oneGroupBoard } from "./oneGroupFixture.ts";
import { strokeInkBoard } from "./strokeFixtures.ts";
import { builtInTemplatesBoard } from "./templateFixtures.ts";
import type { ReadOnlyReason } from "../../packages/app/src/boardAccess.ts";
import type { CommentThread } from "@notorious/protocol";
import { type ReactNode, useMemo } from "react";
import { BoardHarness } from "./boardHarness/boardHarness.tsx";
import { COUNTED_OPTIONS } from "./countedDrawings.ts";
import {
  arrangeBoard,
  buriedLineBoard,
  copiesBoard,
  framesBoard,
  layersBoard,
  lockedBoard,
  mindMapBoard,
  shapeFlowBoard,
  shapesBoard,
  singleBlockBoard,
  spacingBoard,
  subFlowBoard,
} from "./fixtures/structureBoards.ts";
import {
  blockDetailsBoard,
  longNoteBoard,
  notesBoard,
  stickyAuthorsBoard,
  stickyColorsBoard,
  stickyShapesBoard,
  stylesBoard,
  tagsBoard,
} from "./fixtures/noteBoards.ts";
import {
  bordersBoard,
  contrastBoard,
  fillsBoard,
  fontsBoard,
  shapesGeneratedBoard,
  sizesBoard,
  styledGeneratedBoard,
  sweptBordersBoard,
} from "./fixtures/styleBoards.ts";
import {
  convertibleBoard,
  generatedBoard,
  generatedCount,
  type HarnessBoard,
  perKindBoard,
  smallBoard,
} from "./fixtures/baseBoards.ts";
import { visualRowsBoard } from "./visualRowsBoard.ts";
import { noteFacesBoard, noteWithoutAFaceBoard } from "./noteFacesFixture.ts";
import { mindMapRootBoard } from "./mindMapFixtures.ts";
import { scriptsBoard } from "./scriptFixtures.ts";
import {
  arrowheadsBoard,
  connectFrameBoard,
  connectorsBoard,
  curvedBoard,
  elbowedBoard,
  flowingLinesBoard,
  lineAvoidBoard,
  lineJumpsBoard,
  lineLabelsBoard,
  lineMarksBoard,
  lineStylesBoard,
  lockedLinesBoard,
} from "./connectorFixtures.ts";
import { frameContentsBoard } from "./frameContentsFixtures.ts";
import { clipLinesBoard } from "./clipLinesFixtures.ts";
import { linesInOrder, stackedInOrder } from "./fakeStacking.ts";
import {
  hostileLinkBoard,
  linkCardsBoard,
  linkPageCardsBoard,
  singleLinkBoard,
} from "./linkFixtures.ts";
import { bodiesBoard, textBoard, titlesBoard, wordsBoard } from "./textFixtures.ts";
import { richTextBoard } from "./richTextFixtures.ts";
import { stickyFitBoard } from "./stickyFitFixtures.ts";
import { pictureTextBoard } from "./pictureTextFixtures.ts";
import { cameraOnMiddle } from "./screenGeometry.ts";
import { mixedGeneratedBoard } from "./mixedBoard.ts";
import { framesPanelBoard, manyFramesBoard } from "./framesPanelBoard.ts";
import { linkedBoard } from "./linkedBoard.ts";
import { rotationBoard, rotationGroupBoard, turnedGeneratedBoard } from "./rotationFixtures.ts";
import { stampsBoard, stampsGeneratedBoard } from "./stampFixtures.ts";
import { stickiesGeneratedBoard } from "./stickyBoardFixtures.ts";
import { placeholdersGeneratedBoard } from "./placeholderFixtures.ts";
import { chippedGeneratedBoard } from "./chipFixtures.ts";
import { pointedGeneratedBoard } from "./pointedFixtures.ts";
import { mermaidBoard, mermaidStatesBoard } from "./mermaidFixtures.ts";
import { flipBoard } from "./flipFixtures.ts";
import { drawingsGeneratedBoard, strokesBoard } from "./strokeFixtures.ts";
import { type LargeKind, largeKindBoard, largeKindComments } from "./largeKindFixtures.ts";
import { imageFailuresBoard, imagesBoard } from "./imageFixtures.ts";
import { outlinedSelectionBoard, type OvalSelectors } from "./outlinedSelectionFixtures.ts";
import { usePluginOff } from "./pluginOff.ts";
import { ConnectionBanner } from "../../packages/app/src/connectionBanner.tsx";

/**
 * The board story's arguments, which Storybook's controls change.
 */
export interface BoardStoryArgs {
  /**
   * Which board: the small one, one block of each kind, two frames (one holding stickies, one
   * empty), two notes (one folded), one note as long as a note may be, or one generated with
   * `count` blocks.
   */
  readonly fixture:
    | "small"
    | "per-kind"
    | "visual-rows"
    | "single"
    | "frames"
    | "sub-flow"
    | "frames-panel"
    | "many-frames"
    | "two-notes"
    | "generated"
    | "styles"
    | "colored"
    | "copies"
    | "arrange"
    | "spacing"
    | "buried-line"
    | "layers"
    | "link"
    | "link-names"
    | "linked"
    | "link-cards"
    | "link-page-cards"
    | "long-note"
    | "locked"
    | "shapes"
    | "stroke-ink"
    | "one-group"
    | "shape-text"
    | "basic-shapes"
    | "shape-flow"
    | "mind-map"
    | "mind-map-root"
    | "text"
    | "titles"
    | "bodies"
    | "words"
    | "connectors"
    | "locked-lines"
    | "connect-frame"
    | "arrowheads"
    | "line-styles"
    | "flowing-lines"
    | "line-jumps"
    | "line-avoid"
    | "elbowed"
    | "curved"
    | "line-labels"
    | "line-marks"
    | "fitted-text"
    | "picture-text"
    | "frame-contents"
    | "clip-lines"
    | "rotation"
    | "flip"
    | "rotation-group"
    | "drawings"
    | "pictures"
    | "picture-failures"
    | "shape-long-text"
    | "fills"
    | "borders"
    | "swept-borders"
    | "sizes"
    | "fonts"
    | "note-faces"
    | "note-no-face"
    | "scripts"
    | "contrast"
    | "shaped-stickies"
    | "sticky-authors"
    | "block-info"
    | "rich-text"
    | "tags"
    | "convertible"
    | "built-in-templates"
    | "stamps"
    | "diagrams"
    | "diagram-states"
    | "diagram-states-settled";
  /**
   * The state of the one board link card a `link` board holds: ok, deleted, missing or self, or
   * locked for an ok card locked in place; `page` and `page-locked` hold one web page link card
   * instead, free or locked in place.
   */
  readonly link?: string;
  /**
   * Whether a generated board's blocks each carry a style (the styled performance story).
   */
  readonly styled?: boolean;
  /**
   * Whether every fifth block of a generated board is a shape (the shapes performance story, #53).
   */
  readonly shapes?: boolean;
  /**
   * Who has ovals selected on the shapes board, whose cells there are made ovals (the outlined
   * selection performance stories, #4274): one agent 200 of them, or a crowd of fifteen 500 each.
   */
  readonly selectedOvals?: OvalSelectors;
  /**
   * Whether every block of a generated board is a shape turned by its own angle (the turned
   * performance story, ADR-0104).
   */
  readonly turned?: boolean;
  /**
   * The id of a plugin turned off while the story is on screen, so its blocks draw as the
   * placeholder (#3454); every plugin stays as it was when left out.
   */
  readonly pluginOff?: string;
  /**
   * Whether the lost-connection banner sits above the board and pushes it down, as in the window
   * (the pushed performance story, #1714).
   */
  readonly pushed?: boolean;
  /**
   * Whether every block of a generated board is a stamp, through every stamp in turn (the stamps
   * performance story, #1310).
   */
  readonly stamps?: boolean;
  /**
   * The kind every block of a generated board is made, for the per-kind performance stories (#1819):
   * a text block, a note or a frame.
   */
  readonly largeOf?: LargeKind;
  /**
   * Whether every block of a generated board is a sticky, through every sticky color in turn (the
   * stickies performance story, #1544).
   */
  readonly stickies?: boolean;
  /**
   * Whether every block of a generated board is a drawing (the drawings performance story,
   * #1544).
   */
  readonly drawings?: boolean;
  /**
   * Whether every second block of a generated board is a later version's placeholder (the
   * placeholders performance story, #1570).
   */
  readonly placeholders?: boolean;
  /**
   * Whether every block of a generated board carries two tags as chips (the chips performance
   * story, #1741).
   */
  readonly chipped?: boolean;
  /**
   * Whether every fiftieth block of a generated board is a table that points at its dataset
   * (the pointed blocks performance story, #1723).
   */
  readonly pointed?: boolean;
  /**
   * Whether a generated board is the mixed one (#159): frames of stickies, notes of 5 to 30
   * lines and shapes, with connectors between them.
   */
  readonly mixed?: boolean;
  /**
   * Whether the mixed board's frames clip their contents (#134): 200 clipping frames, each area
   * frame narrowed so its last column hangs half over its edge, holding an inner clipping frame.
   */
  readonly clipped?: boolean;
  /**
   * Whether others' changes reach the scene once a frame, merged (#270).
   */
  readonly batched?: boolean;
  /**
   * The kind of the one block a `single` board holds.
   */
  readonly kind?: string;
  /**
   * How many blocks a generated board has, from 0 to 10,000.
   */
  readonly count: number;
  /**
   * The zoom to open at, with the board's middle in the middle of the screen; 0 fits the board
   * to the screen, as the app opens a board.
   */
  readonly zoom: number;
  /**
   * The id of the block the story is about, or the ids of the blocks it is about: the view opens
   * with the middle of that block, or of all of them together, in the middle of the screen, so a
   * picture of the story shows it whole (#1115); the board's middle when left out.
   */
  readonly focus?: string | readonly string[];
  /**
   * Whether the scene draws through drawings that count their use (countedDrawings.ts).
   */
  readonly counted?: boolean;
  /**
   * The tone the stickies are drawn in: amber, pink, green, blue or violet.
   */
  readonly tone?: string;
  /**
   * Whether the selection toolbar shows only from the keyboard (#101); on every selection when
   * left out.
   */
  readonly toolbarKeyboardOnly?: boolean;
  /**
   * Comment threads drawn as pins over the board (#208); none when left out.
   */
  readonly comments?: readonly CommentThread[];
  /**
   * Whether the editors check spelling, as the "Check spelling" setting says (#212); on when
   * not given.
   */
  readonly spellCheck?: boolean;
  /**
   * Whether the app's tool rail is drawn over the board.
   */
  readonly rail?: boolean;
  /**
   * Whether the context toolbar and the right-click menu are drawn, as in the app.
   */
  readonly contextUi?: boolean;
  /**
   * Whether the board screen's floating chrome reads the board store as the app does: the
   * selection and the camera kept there, and the Layers panel (#140) able to open.
   */
  readonly chrome?: boolean;
  /**
   * Why the board is read-only, for the read-only stories (#237); writable when left out.
   */
  readonly readOnly?: ReadOnlyReason;
  /**
   * Whether the one-time wheel banner is over the board, as in a new window (#4431).
   */
  readonly wheelBanner?: boolean;
  /**
   * The block whose card is made to throw, for `Blocks/Failure` (#95).
   */
  readonly failingBlock?: string;
  /**
   * Whether the board opens as the app's first load does, the blocks meeting the view first and
   * the rest a slice a frame, the open timed for the performance probe (#160).
   */
  readonly opening?: boolean;
  /**
   * Whether the real Solve Engine works a note out as its text changes, in a worker, and its answers
   * reach the scene and the editor as the core's do (solveStandIn.ts, #1502).
   */
  readonly solve?: boolean;
  /**
   * Whether the command palette also lists the vault's recipes, three saved scripts a stand-in
   * for the core lists after the palette opens (recipeFixtures.ts, #1777).
   */
  readonly recipes?: RecipeFixture;
  /**
   * Drawn over the board's end edge, as a side panel is (the Activity log at length, #1446).
   */
  readonly aside?: ReactNode;
}

/**
 * Whether a block is one the story is about: every block when the story names none, otherwise
 * the block or blocks it names.
 */
function isFocused(id: string, focus: string | readonly string[] | undefined): boolean {
  if (focus === undefined) return true;
  return typeof focus === "string" ? id === focus : focus.includes(id);
}

/**
 * The board story: the fixture its arguments name, in the harness.
 */
export function BoardStory(args: BoardStoryArgs): ReactNode {
  usePluginOff(args.pluginOff);
  const count = generatedCount(args.count);
  const board = useMemo(
    () =>
      fixtureBoard(
        args.fixture,
        count,
        args.kind ?? args.link ?? "",
        generatedLook(args),
        args.largeOf,
      ),
    [
      args.fixture,
      count,
      args.kind,
      args.link,
      args.styled,
      args.shapes,
      args.selectedOvals,
      args.turned,
      args.stamps,
      args.stickies,
      args.placeholders,
      args.chipped,
      args.pointed,
      args.mixed,
      args.largeOf,
    ],
  );
  const camera = useMemo(
    () =>
      cameraOnMiddle(
        board.blocks.filter((block) => isFocused(block.id, args.focus)),
        args.zoom,
        { width: innerWidth - 16, height: innerHeight - 16 },
      ) ?? cameraOnMiddle(board.blocks, args.zoom, {
        width: innerWidth - 16,
        height: innerHeight - 16,
      }),
    [board, args.zoom, args.focus],
  );
  const label = args.fixture === "generated"
    ? `Generated board of ${count} blocks`
    : args.fixture === "per-kind"
    ? "One of each kind"
    : args.fixture === "visual-rows"
    ? "One of each kind and a new frame"
    : args.fixture === "single"
    ? `One ${args.kind ?? "block"}`
    : args.fixture === "frames-panel"
    ? "Frames to list"
    : args.fixture === "many-frames"
    ? `${count} frames`
    : args.fixture === "frames"
    ? "Two frames"
    : args.fixture === "sub-flow"
    ? "A sub flow"
    : args.fixture === "two-notes"
    ? "Two notes"
    : args.fixture === "styles"
    ? "Block styles"
    : args.fixture === "colored"
    ? "Sticky colors"
    : args.fixture === "copies"
    ? "Copies"
    : args.fixture === "link"
    ? "A board link"
    : args.fixture === "link-names"
    ? "Board links with odd names"
    : args.fixture === "linked"
    ? "Blocks that link somewhere"
    : args.fixture === "link-cards"
    ? `${count} board links`
    : args.fixture === "link-page-cards"
    ? `${count} link cards`
    : args.fixture === "long-note"
    ? "A very long note"
    : args.fixture === "locked"
    ? "Locked blocks"
    : args.fixture === "basic-shapes"
    ? "Every basic shape"
    : args.fixture === "shapes"
    ? "Every shape"
    : args.fixture === "stroke-ink"
    ? "Stroke inks"
    : args.fixture === "one-group"
    ? "One group of 5,000"
    : args.fixture === "stamps"
    ? "A vote in stamps"
    : args.fixture === "diagrams"
    ? "Mermaid diagrams"
    : args.fixture === "diagram-states"
    ? "Mermaid diagram states"
    : args.fixture === "diagram-states-settled"
    ? "Mermaid diagram states, none held in its first draw"
    : args.fixture === "shape-flow"
    ? "A shape joined to a sticky"
    : args.fixture === "mind-map"
    ? "A mind map's root"
    : args.fixture === "mind-map-root"
    ? "A mind map's root pill"
    : args.fixture === "text"
    ? "Text blocks"
    : args.fixture === "titles"
    ? "Odd titles on frames and notes"
    : args.fixture === "bodies"
    ? "Odd words on stickies and shapes"
    : args.fixture === "words"
    ? "Odd words on text blocks and notes"
    : args.fixture === "connectors"
    ? "Connectors"
    : args.fixture === "locked-lines"
    ? "Connectors, one locked"
    : args.fixture === "connect-frame"
    ? "A sticky and a frame to join"
    : args.fixture === "arrowheads"
    ? "Every arrowhead"
    : args.fixture === "line-styles"
    ? "Line styles"
    : args.fixture === "line-labels"
    ? "Connector labels"
    : args.fixture === "line-marks"
    ? "A selected line's marks"
    : args.fixture === "elbowed"
    ? "Elbowed connectors"
    : args.fixture === "curved"
    ? "Curved connectors"
    : args.fixture === "fitted-text"
    ? "Stickies fitting their text"
    : args.fixture === "picture-text"
    ? "Text in a picture and on its card"
    : args.fixture === "clip-lines"
    ? "Lines through clipping frames"
    : args.fixture === "frame-contents"
    ? "Frames and what they hold"
    : args.fixture === "rotation"
    ? "Turned blocks"
    : args.fixture === "rotation-group"
    ? "Blocks turned together"
    : args.fixture === "drawings"
    ? "Drawings"
    : args.fixture === "pictures"
    ? "Images"
    : args.fixture === "picture-failures"
    ? "Images that failed"
    : args.fixture === "shape-long-text"
    ? "A shape with long text"
    : args.fixture === "fills"
    ? "Fills"
    : args.fixture === "swept-borders"
    ? "Swept borders"
    : args.fixture === "borders"
    ? "Borders"
    : args.fixture === "sizes"
    ? "Type sizes"
    : args.fixture === "fonts"
    ? "Fonts"
    : args.fixture === "note-faces"
    ? "Note faces"
    : args.fixture === "note-no-face"
    ? "Note with no face"
    : args.fixture === "scripts"
    ? "Scripts"
    : args.fixture === "contrast"
    ? "Contrast"
    : args.fixture === "shaped-stickies"
    ? "Sticky shapes"
    : args.fixture === "sticky-authors"
    ? "Sticky authors"
    : args.fixture === "block-info"
    ? "Block info"
    : args.fixture === "rich-text"
    ? "Rich text"
    : args.fixture === "tags"
    ? "Tags"
    : args.fixture === "convertible"
    ? "Switch type"
    : "Trip planning";
  const options = args.counted === true ? COUNTED_OPTIONS : undefined;
  const comments = args.comments ??
    (args.largeOf === undefined ? undefined : largeKindComments(args.largeOf, board));
  return (
    <BoardHarness
      board={board}
      label={label}
      {...(camera === undefined ? {} : { camera })}
      {...(options === undefined ? {} : { options })}
      {...(args.tone === undefined ? {} : { tone: args.tone })}
      {...(comments === undefined ? {} : { comments })}
      {...(args.toolbarKeyboardOnly === true ? { toolbarKeyboardOnly: true } : {})}
      {...(args.spellCheck === undefined ? {} : { spellCheck: args.spellCheck })}
      {...(args.rail === true ? { rail: true } : {})}
      {...(args.contextUi === true ? { contextUi: true } : {})}
      {...(args.chrome === true ? { chrome: true } : {})}
      {...(args.batched === true ? { batched: true } : {})}
      {...(args.readOnly === undefined ? {} : { readOnly: args.readOnly })}
      {...(args.wheelBanner === true ? { wheelBanner: true } : {})}
      {...(args.failingBlock === undefined ? {} : { failingBlock: args.failingBlock })}
      {...(args.opening === true ? { opening: true } : {})}
      {...(args.solve === true ? { solve: true } : {})}
      {...(args.recipes === undefined ? {} : { recipes: args.recipes })}
      {...(args.pushed === true
        ? { titleBar: <ConnectionBanner loss="core" onReload={() => {}} /> }
        : {})}
      {...(args.aside === undefined ? {} : { aside: args.aside })}
    />
  );
}

/**
 * How a generated board's blocks look: as they are, each styled, every fifth a shape, or the
 * mixed board of frames, notes, stickies, shapes and connectors.
 */
type GeneratedLook =
  | "plain"
  | "styled"
  | "shapes"
  | "agent-ovals"
  | "crowd-ovals"
  | "turned"
  | "stamps"
  | "stickies"
  | "drawings"
  | "placeholders"
  | "chipped"
  | "pointed"
  | "kind"
  | "mixed"
  | "clipped";

/**
 * The look the story's arguments ask a generated board for.
 */
function generatedLook(args: BoardStoryArgs): GeneratedLook {
  if (args.largeOf !== undefined) return "kind";
  if (args.mixed === true) return args.clipped === true ? "clipped" : "mixed";
  if (args.selectedOvals !== undefined) {
    return args.selectedOvals === "agent" ? "agent-ovals" : "crowd-ovals";
  }
  if (args.shapes === true) return "shapes";
  if (args.turned === true) return "turned";
  if (args.stamps === true) return "stamps";
  if (args.stickies === true) return "stickies";
  if (args.drawings === true) return "drawings";
  if (args.placeholders === true) return "placeholders";
  if (args.chipped === true) return "chipped";
  if (args.pointed === true) return "pointed";
  return args.styled === true ? "styled" : "plain";
}

/**
 * The board a fixture names: generated with `count` blocks, or a single block of `kind`.
 */
function fixtureBoard(
  fixture: BoardStoryArgs["fixture"],
  count: number,
  kind: string,
  look: GeneratedLook = "plain",
  largeOf?: LargeKind,
): HarnessBoard {
  const board = unstackedBoard(fixture, count, kind, look, largeOf);
  const blocks = stackedInOrder(board.blocks);
  return {
    ...board,
    blocks,
    connectors: linesInOrder(blocks, board.connectors),
  };
}

/**
 * The board a fixture names, its blocks in the order they draw but with no keys yet.
 */
function unstackedBoard(
  fixture: BoardStoryArgs["fixture"],
  count: number,
  kind: string,
  look: GeneratedLook,
  largeOf?: LargeKind,
): HarnessBoard {
  if (fixture === "generated") {
    if (look === "kind" && largeOf !== undefined) return largeKindBoard(largeOf, count);
    if (look === "mixed") return mixedGeneratedBoard(count);
    if (look === "clipped") return mixedGeneratedBoard(count, true);
    if (look === "shapes") return shapesGeneratedBoard(count);
    if (look === "agent-ovals") return outlinedSelectionBoard(count, "agent");
    if (look === "crowd-ovals") return outlinedSelectionBoard(count, "crowd");
    if (look === "turned") return turnedGeneratedBoard(count);
    if (look === "stamps") return stampsGeneratedBoard(count);
    if (look === "stickies") return stickiesGeneratedBoard(count);
    if (look === "drawings") return drawingsGeneratedBoard(count);
    if (look === "placeholders") return placeholdersGeneratedBoard(count);
    if (look === "chipped") return chippedGeneratedBoard(count);
    if (look === "pointed") return pointedGeneratedBoard(count);
    return look === "styled" ? styledGeneratedBoard(count) : generatedBoard(count);
  }
  if (fixture === "link") return singleLinkBoard(kind);
  if (fixture === "link-names") return hostileLinkBoard();
  if (fixture === "linked") return linkedBoard();
  if (fixture === "link-cards") return linkCardsBoard(count);
  if (fixture === "link-page-cards") return linkPageCardsBoard(count);
  if (fixture === "styles") return stylesBoard();
  if (fixture === "colored") return stickyColorsBoard();
  if (fixture === "copies") return copiesBoard();
  if (fixture === "arrange") return arrangeBoard();
  if (fixture === "spacing") return spacingBoard();
  if (fixture === "buried-line") return buriedLineBoard();
  if (fixture === "layers") return layersBoard();
  if (fixture === "locked") return lockedBoard();
  if (fixture === "shapes") return shapesBoard();
  if (fixture === "stamps") return stampsBoard();
  if (fixture === "diagrams") return mermaidBoard();
  if (fixture === "diagram-states") return mermaidStatesBoard();
  if (fixture === "diagram-states-settled") return mermaidStatesBoard(false);
  if (fixture === "basic-shapes") return shapesBoard(true);
  if (fixture === "shape-flow") return shapeFlowBoard();
  if (fixture === "mind-map") return mindMapBoard();
  if (fixture === "mind-map-root") return mindMapRootBoard();
  if (fixture === "text") return textBoard();
  if (fixture === "titles") return titlesBoard();
  if (fixture === "bodies") return bodiesBoard();
  if (fixture === "words") return wordsBoard();
  if (fixture === "connectors") return connectorsBoard();
  if (fixture === "locked-lines") return lockedLinesBoard();
  if (fixture === "connect-frame") return connectFrameBoard();
  if (fixture === "arrowheads") return arrowheadsBoard();
  if (fixture === "line-styles") return lineStylesBoard();
  if (fixture === "flowing-lines") return flowingLinesBoard();
  if (fixture === "line-jumps") return lineJumpsBoard();
  if (fixture === "line-avoid") return lineAvoidBoard();
  if (fixture === "elbowed") return elbowedBoard();
  if (fixture === "curved") return curvedBoard();
  if (fixture === "line-labels") return lineLabelsBoard();
  if (fixture === "line-marks") return lineMarksBoard();
  if (fixture === "fitted-text") return stickyFitBoard();
  if (fixture === "picture-text") return pictureTextBoard();
  if (fixture === "frame-contents") return frameContentsBoard();
  if (fixture === "clip-lines") return clipLinesBoard();
  if (fixture === "rotation") return rotationBoard();
  if (fixture === "flip") return flipBoard();
  if (fixture === "rotation-group") return rotationGroupBoard();
  if (fixture === "drawings") return strokesBoard();
  if (fixture === "pictures") return imagesBoard();
  if (fixture === "picture-failures") return imageFailuresBoard();
  if (fixture === "shape-long-text") return longShapeTextBoard();
  if (fixture === "fills") return fillsBoard();
  if (fixture === "borders") return bordersBoard();
  if (fixture === "swept-borders") return sweptBordersBoard();
  if (fixture === "sizes") return sizesBoard();
  if (fixture === "fonts") return fontsBoard();
  if (fixture === "note-faces") return noteFacesBoard();
  if (fixture === "note-no-face") return noteWithoutAFaceBoard();
  if (fixture === "stroke-ink") return strokeInkBoard();
  if (fixture === "one-group") return oneGroupBoard();
  if (fixture === "shape-text") return shapeTextBoard();
  if (fixture === "scripts") return scriptsBoard();
  if (fixture === "contrast") return contrastBoard();
  if (fixture === "shaped-stickies") return stickyShapesBoard();
  if (fixture === "sticky-authors") return stickyAuthorsBoard();
  if (fixture === "block-info") return blockDetailsBoard();
  if (fixture === "rich-text") return richTextBoard();
  if (fixture === "tags") return tagsBoard();
  if (fixture === "convertible") return convertibleBoard();
  if (fixture === "built-in-templates") return builtInTemplatesBoard();
  if (fixture === "single") return singleBlockBoard(kind);
  if (fixture === "per-kind") return perKindBoard();
  if (fixture === "visual-rows") return visualRowsBoard();
  if (fixture === "frames") return framesBoard();
  if (fixture === "sub-flow") return subFlowBoard();
  if (fixture === "frames-panel") return framesPanelBoard();
  if (fixture === "many-frames") return manyFramesBoard(count);
  if (fixture === "two-notes") return notesBoard();
  if (fixture === "long-note") return longNoteBoard();
  return smallBoard();
}
