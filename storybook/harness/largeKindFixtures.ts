/**
 * @module
 * The largest boards of one kind each (#1819): 10,000 blocks of a text block, a note, a frame or an
 * image, or of notes with a comment pin each or in groups of five, with the words, results and titles a person's board of that kind has, which the performance probe
 * pans and zooms against `canvas.pan-zoom.fps` beside the largest mixed board. Each is the generated
 * board's grid with every block made the kind; its stories are `canvas-board--largest-<kind>-board`.
 */
import type { SceneBlock } from "@notorious/canvas";
import { MERMAID } from "@notorious/plugin-diagrams/model";
import { SHAPE_TYPES } from "@notorious/model/blocks";
import { shapeLabel } from "@notorious/plugin-shapes/model";
import type { CommentThread } from "@notorious/protocol";
import { generatedBoard, generatedId, type HarnessBoard } from "./fixtures/baseBoards.ts";
import { alphaBoard, type AlphaMakers } from "./alphaBoardFixtures.ts";
import { mindMapsBoard } from "./largeMapFixtures.ts";

/**
 * How one largest board makes the generated board's block `index` of the kind: the block's fields
 * over the cell it stood in, and whether the notes' results stay with the board.
 */
interface LargeKindSpecification {
  readonly made: (index: number) => Partial<SceneBlock>;
  readonly results: boolean;
  /**
   * The whole board, for a kind whose blocks are joined by lines and so are not the cells of the
   * generated board; `made` is then not used.
   */
  readonly built?: (count: unknown) => HarnessBoard;
  /**
   * Works on the made blocks as a whole, for what one block cannot know alone: a group's box is
   * its members'.
   */
  readonly finish?: (blocks: readonly SceneBlock[]) => readonly SceneBlock[];
  /**
   * The comment threads the board holds, one a block.
   */
  readonly threads?: (blocks: readonly SceneBlock[]) => readonly CommentThread[];
}

/**
 * How many blocks a group and its members make: the group and the five it holds.
 */
const GROUP_SPAN = 6;

/**
 * The box round `members`, the way the collaboration server fits a group.
 */
function boxRound(members: readonly SceneBlock[]): Pick<SceneBlock, "x" | "y" | "w" | "h"> {
  const left = Math.min(...members.map((member) => member.x));
  const top = Math.min(...members.map((member) => member.y));
  const right = Math.max(...members.map((member) => member.x + member.w));
  const bottom = Math.max(...members.map((member) => member.y + member.h));
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/**
 * Every group's box made the box round the blocks that name it.
 */
function fitGroups(blocks: readonly SceneBlock[]): readonly SceneBlock[] {
  const members = new Map<string, SceneBlock[]>();
  for (const block of blocks) {
    if (block.parent === null) continue;
    members.set(block.parent, [...(members.get(block.parent) ?? []), block]);
  }
  return blocks.map((block) => {
    const held = members.get(block.id);
    return held === undefined ? block : { ...block, ...boxRound(held) };
  });
}

/**
 * The sources the largest board of diagrams draws, twelve in all so the drawings are shared as a
 * person's repeated diagrams are: a flowchart of three steps with each step named differently.
 */
const DIAGRAM_SOURCES = Object.freeze(
  [
    "Idea",
    "Plan",
    "Build",
    "Test",
    "Ship",
    "Learn",
    "Draft",
    "Review",
    "Fix",
    "Launch",
    "Watch",
    "Tune",
  ]
    .map((step, at, steps) =>
      `flowchart LR
  start[${step}] --> next[${steps[(at + 1) % steps.length]}] --> done[Done]`
    ),
);

/**
 * One thread a block, pinned near the block's top end corner, by a person or the agent in turn.
 */
function threadsOn(blocks: readonly SceneBlock[]): readonly CommentThread[] {
  return blocks.map((block, index): CommentThread => {
    const author = index % 2 === 0
      ? { kind: "person" as const, name: "Ben Okafor" }
      : { kind: "agent" as const, name: "Scout" };
    return {
      id: `thread-${block.id}`,
      anchor: { type: "block", block: block.id, x: 0.9, y: 0.1 },
      createdBy: author,
      messages: [{
        id: "m1",
        author,
        text: `A question about ${block.title}`,
        createdAt: 1_700_000_000_000 + index * 60_000,
        mentions: [],
      }],
    };
  });
}

/**
 * How many of the outlines the largest board of shapes draws: the reference whiteboard's 21 basic
 * ones, in turn.
 */
const BASIC_OUTLINES = 21;

/**
 * How one cell of the largest board of shapes is made: a basic outline in turn, named by its label.
 */
function shapeCell(index: number): Partial<SceneBlock> {
  const outline = SHAPE_TYPES[index % BASIC_OUTLINES] ?? SHAPE_TYPES[0] ?? "rectangle";
  return { kind: "shape", title: "", text: shapeLabel(outline), style: { shape: outline } };
}

/**
 * How many different pictures the largest board of images draws, so the board's pictures are
 * shared as a person's repeated ones are.
 */
const PICTURE_COUNT = 24;

/**
 * The largest boards, by name.
 */
const SPECIFICATIONS = Object.freeze(
  {
    // A heading every fourth block, a short numbered line in the rest.
    text: {
      made: (index: number) => ({
        kind: "textBlock",
        w: 180,
        h: 42,
        title: "",
        text: index % 4 === 0
          ? `Heading ${index + 1}`
          : `A line of text, number ${index + 1}, on the board`,
      }),
      results: false,
    },
    // Three lines each, the answers of which the board's results hold.
    note: {
      made: (index: number) => ({
        kind: "note",
        title: `Note ${index + 1}`,
        text: `Hours: ${index % 12} * 8\nRate: 95\nCost: Hours * Rate`,
      }),
      results: true,
    },
    // A titled frame, its name drawn above it at one size on screen.
    frame: {
      made: (index: number) => ({ kind: "frame", title: `Frame ${index + 1}`, text: "" }),
      results: false,
    },
    // A picture from one of twenty-four, each in the proportions of a photograph, with alt text.
    image: {
      made: (index: number) => ({
        kind: "image",
        title: "",
        text: `A picture, number ${index + 1}`,
        image: {
          asset: `${
            (0x0010 + (index % PICTURE_COUNT) * 15).toString(16).padStart(4, "0").repeat(16)
          }.png`,
          width: 1600,
          height: 1200,
        },
      }),
      results: false,
    },
    // The board's notes, each with a comment pin on it.
    comment: {
      made: () => ({}),
      results: true,
      threads: threadsOn,
    },
    // A flowchart of one of twelve sources, drawn once for every block that holds it.
    diagram: {
      made: (index: number) => ({
        kind: MERMAID.kind,
        title: "",
        text: DIAGRAM_SOURCES[index % DIAGRAM_SOURCES.length] ?? "",
      }),
      results: false,
    },
    // A hundred maps of a hundred nodes, each node joined to its parent by a curved line.
    mindMap: {
      made: () => ({}),
      results: false,
      built: mindMapsBoard,
    },
    // The basic outlines, one a block, each holding its name.
    shape: { made: shapeCell, results: false },
    // Every kind of the alpha at once, with a comment pin on each note.
    alpha: {
      made: () => ({}),
      results: false,
      built: (count: unknown) => alphaBoard(count, alphaMakers()),
      // The notes are the blocks of the kind the note maker makes.
      threads: (blocks: readonly SceneBlock[]) => {
        const noteKind = alphaMakers().note(0).kind;
        return threadsOn(blocks.filter((block) => block.kind === noteKind));
      },
    },
    // A group of five notes then the next, the box of each its members'.
    group: {
      made: (index: number) =>
        index % GROUP_SPAN === 0
          ? { kind: "group", title: "", text: "" }
          : { parent: generatedId(index - (index % GROUP_SPAN)) },
      results: false,
      finish: fitGroups,
    },
  } as const satisfies Readonly<Record<string, LargeKindSpecification>>,
);

/**
 * How each kind of the alpha board fills a cell: the same cells the boards of one kind make.
 */
function alphaMakers(): AlphaMakers {
  return {
    text: SPECIFICATIONS.text.made,
    note: SPECIFICATIONS.note.made,
    shape: shapeCell,
    frame: SPECIFICATIONS.frame.made,
    image: SPECIFICATIONS.image.made,
    group: SPECIFICATIONS.group.made,
    fit: fitGroups,
  };
}

/**
 * The kind of the groups on the alpha board, as the group maker makes it.
 */
export function alphaGroupKind(): SceneBlock["kind"] | undefined {
  return alphaMakers().group(0).kind;
}

/**
 * The names of the largest boards of one kind.
 */
export const LARGE_KINDS: readonly LargeKind[] = Object.freeze(
  Object.keys(SPECIFICATIONS).filter((name): name is LargeKind => name in SPECIFICATIONS),
);

/**
 * The name of one of the largest boards of one kind.
 */
export type LargeKind = keyof typeof SPECIFICATIONS;

/**
 * The generated board of `count` cells with every block of the kind named, a note keeping the
 * results its lines work out to and the others none.
 */
export function largeKindBoard(kind: LargeKind, count: unknown): HarnessBoard {
  const specification: LargeKindSpecification = SPECIFICATIONS[kind];
  if (specification.built !== undefined) return specification.built(count);
  const board = generatedBoard(count);
  const made = board.blocks.map((given, index): SceneBlock => ({
    ...given,
    ...specification.made(index),
  }));
  const blocks = specification.finish?.(made) ?? made;
  return { ...board, blocks, results: specification.results ? board.results : [] };
}

/**
 * The comment threads the largest board of the kind holds on `board`, one a block for the board of
 * comments, and none for the rest (which draw no comment layer).
 */
export function largeKindComments(
  kind: LargeKind,
  board: HarnessBoard,
): readonly CommentThread[] | undefined {
  const specification: LargeKindSpecification = SPECIFICATIONS[kind];
  return specification.threads?.(board.blocks);
}
