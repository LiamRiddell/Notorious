/**
 * @module
 * The sample project behind Home's **Try the sample project** (docs/product/app-flows.md,
 * S-HOME-EMPTY): a read-write project, Japan trip 2027, with four boards whose notes calculate,
 * so a person can see what Notorious does before starting their own. It is made with the same
 * registered commands a person or an agent uses: a project, its boards, then each board's
 * blocks through `board.block.add`. Its words are the catalog's, said when the sample is made, so
 * the project is written into the vault once, in the language shown then.
 */
import type { BlockStyle } from "@notorious/protocol";
import type { CommandCall } from "./edits.ts";
import { translate } from "./language.ts";

/**
 * One block of a sample board, placed and filled.
 */
export interface SampleBlock {
  readonly kind: "note" | "sticky" | "frame" | "shape";
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly title?: string;
  readonly text?: string;
  /**
   * The index, in its board's blocks, of the frame it sits in.
   */
  readonly frame?: number;
  /**
   * The style it starts with (a mind map's root, #1902); the kind's own when left out.
   */
  readonly style?: BlockStyle;
}

/**
 * A sample board: its name and blocks.
 */
export interface SampleBoard {
  readonly name: string;
  readonly blocks: readonly SampleBlock[];
}

/**
 * The sample project's name, in the language shown now.
 */
export function sampleProjectName(): string {
  return translate("sampleProject.name");
}

/**
 * The Trip budget board: notes that add up what the trip costs.
 */
function budgetBoard(): SampleBoard {
  // Three notes whose lines calculate, and a sticky reminder beside them.
  return {
    name: translate("sampleProject.budget.name"),
    blocks: [
      {
        kind: "note",
        x: 0,
        y: 0,
        w: 360,
        h: 220,
        title: translate("sampleProject.budget.gettingThere"),
        text: translate("sampleProject.budget.gettingThereText"),
      },
      {
        kind: "note",
        x: 420,
        y: 0,
        w: 360,
        h: 220,
        title: translate("sampleProject.budget.staying"),
        text: translate("sampleProject.budget.stayingText"),
      },
      {
        kind: "note",
        x: 0,
        y: 280,
        w: 780,
        h: 180,
        title: translate("sampleProject.budget.altogether"),
        text: translate("sampleProject.budget.altogetherText"),
      },
      {
        kind: "sticky",
        x: 840,
        y: 0,
        w: 200,
        h: 200,
        text: translate("sampleProject.budget.railPass"),
      },
    ],
  };
}

/**
 * One city of the Itinerary board: its frame, and the note about where to stay in it.
 */
function city(x: number, frame: number, name: string, text: string): SampleBlock[] {
  return [
    { kind: "frame", x, y: 0, w: 420, h: 300, title: name },
    {
      kind: "note",
      x: x + 40,
      y: 60,
      w: 340,
      h: 180,
      frame,
      title: translate("sampleProject.itinerary.stay"),
      text,
    },
  ];
}

/**
 * The Itinerary board: a frame for each city, with a note about where to stay.
 */
function itineraryBoard(): SampleBoard {
  return {
    name: translate("sampleProject.itinerary.name"),
    blocks: [
      ...city(
        0,
        0,
        translate("sampleProject.itinerary.tokyo"),
        translate("sampleProject.itinerary.tokyoText"),
      ),
      ...city(
        480,
        2,
        translate("sampleProject.itinerary.kyoto"),
        translate("sampleProject.itinerary.kyotoText"),
      ),
      ...city(
        960,
        4,
        translate("sampleProject.itinerary.osaka"),
        translate("sampleProject.itinerary.osakaText"),
      ),
    ],
  };
}

/**
 * The Packing board: what to buy, and two reminders.
 */
function packingBoard(): SampleBoard {
  // One note to add up, and two stickies to remember.
  return {
    name: translate("sampleProject.packing.name"),
    blocks: [
      {
        kind: "note",
        x: 0,
        y: 0,
        w: 360,
        h: 200,
        title: translate("sampleProject.packing.toBuy"),
        text: translate("sampleProject.packing.toBuyText"),
      },
      {
        kind: "sticky",
        x: 420,
        y: 0,
        w: 200,
        h: 200,
        text: translate("sampleProject.packing.passports"),
      },
      {
        kind: "sticky",
        x: 680,
        y: 0,
        w: 200,
        h: 200,
        text: translate("sampleProject.packing.layers"),
      },
    ],
  };
}

/**
 * The Ideas board: two stickies and a day trip worked out.
 */
function ideasBoard(): SampleBoard {
  // Two stickies of ideas, and a day trip worked out below them.
  return {
    name: translate("sampleProject.ideas.name"),
    blocks: [
      {
        kind: "sticky",
        x: 0,
        y: 0,
        w: 200,
        h: 200,
        text: translate("sampleProject.ideas.nara"),
      },
      {
        kind: "sticky",
        x: 260,
        y: 0,
        w: 200,
        h: 200,
        text: translate("sampleProject.ideas.blossom"),
      },
      {
        kind: "note",
        x: 0,
        y: 260,
        w: 480,
        h: 180,
        title: translate("sampleProject.ideas.dayTrip"),
        text: translate("sampleProject.ideas.dayTripText"),
      },
    ],
  };
}

/**
 * The sample project's boards, in order, in the language shown now.
 */
export function sampleBoards(): readonly SampleBoard[] {
  return [budgetBoard(), itineraryBoard(), packingBoard(), ideasBoard()];
}

/**
 * The commands that fill a board with `board`'s blocks, each given an id from `newId`. Frames
 * come before what sits in them, so every parent exists when its child is added.
 */
export function sampleCalls(board: SampleBoard, newId: () => string): CommandCall[] {
  const ids = board.blocks.map(() => newId());
  return board.blocks.map((block, index) => {
    const parent = block.frame === undefined ? undefined : ids[block.frame];
    const style = block.style === undefined ? {} : { style: { ...block.style } };
    return {
      command: "board.block.add",
      input: {
        block: {
          id: ids[index],
          kind: block.kind,
          x: block.x,
          y: block.y,
          w: block.w,
          h: block.h,
          title: block.title ?? "",
          ...(block.text === undefined ? {} : { text: block.text }),
          ...style,
          ...(parent === undefined ? {} : { parent }),
        },
      },
    };
  });
}
