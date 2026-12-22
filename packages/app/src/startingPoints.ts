/**
 * @module
 * The starting points for a new board (docs/product/app-flows.md, S-BOARD-NEW and
 * S-PROJECT-EMPTY): Blank, Budget, Plan, Mind map and Brainstorm. Each is a set of blocks and
 * connectors added to the new board with registered commands, so a board made from one is an
 * ordinary board that exports and behaves like any other. The person's own templates come
 * later. The Mind map is built from shapes and elbowed lines (#1902), its root marked as the map's,
 * so Tab and Enter grow it as they grow any map.
 */
import type { NuiTone } from "@notorious/ui/kit";
import type { Point } from "@notorious/canvas";
import type { BlockStyle, ConnectorSide } from "@notorious/protocol";
import type { CommandCall } from "./edits.ts";
import { translate } from "./language.ts";
import { type SampleBlock, sampleCalls } from "./sampleProject.ts";
import { EXAMPLES_FEATURE, MIND_MAPS_FEATURE, pageFeatureIsOn } from "./pagePlugins.ts";

/**
 * Which starting point: the kit's BoardCard starters by the same names.
 */
export type StartingPointId = "blank" | "budget" | "plan" | "mind-map" | "brainstorm";

/**
 * A starting point: its name, look, line, and what the board starts with.
 */
export interface StartingPoint {
  readonly id: StartingPointId;
  readonly label: string;
  readonly icon: string;
  readonly tone?: NuiTone;
  readonly description: string;
  /**
   * The name the board is made with, which the person renames straight away.
   */
  readonly boardName: string;
  readonly blocks: readonly SampleBlock[];
  /**
   * Connectors between blocks, by their indexes in `blocks`, each with the side of the first it
   * leaves from when it names one: an elbowed line from that side into the facing side, as a mind
   * map's branches are drawn.
   */
  readonly links?: readonly StartLink[];
  /**
   * The feature held back inside a plugin that ships (ADR-0421) this starting point belongs to: it
   * is not offered while that feature is held.
   */
  readonly feature?: string;
}

/**
 * A connector of a starting point: the indexes of its ends, and the side it leaves from.
 */
export type StartLink =
  | readonly [from: number, to: number]
  | readonly [from: number, to: number, side: ConnectorSide];

/**
 * The side facing `side`, which a branch from it comes into.
 */
const FACING: Readonly<Record<ConnectorSide, ConnectorSide>> = Object.freeze({
  top: "bottom",
  right: "left",
  bottom: "top",
  left: "right",
});

/**
 * The Mind map starting point's root, a full radius pill edged in the first branch color and
 * marked as the map's root (ADR-0423), as the rail's Mind map tile places it.
 */
const MAP_ROOT_STYLE: BlockStyle = Object.freeze({
  fill: "none",
  shape: "round_rectangle",
  cornerRadius: 28,
  border: "violet",
  borderWidth: 2,
  mapRoot: true,
  mapLayout: "two_sided",
});

/**
 * A mind map branch at a place: a rounded shape 160 by 56.
 */
const branch = (x: number, y: number, text: string): SampleBlock => ({
  kind: "shape",
  x,
  y,
  w: 160,
  h: 56,
  text,
  style: Object.freeze({ fill: "none", shape: "round_rectangle", cornerRadius: 12 }),
});

/**
 * A sticky at a place.
 */
const sticky = (x: number, y: number, text: string, frame?: number): SampleBlock => ({
  kind: "sticky",
  x,
  y,
  w: 200,
  h: 180,
  text,
  ...(frame === undefined ? {} : { frame }),
});

/**
 * An empty canvas, the starting point for anything not named.
 */
const BLANK: StartingPoint = {
  id: "blank",
  get label() {
    return translate("startingPoints.blank.label");
  },
  icon: "square",
  get description() {
    return translate("startingPoints.blank.description");
  },
  get boardName() {
    return translate("startingPoints.blank.boardName");
  },
  blocks: [],
};

/**
 * The five starting points, in the order the menu and the cards show them. Their words are
 * read when they are asked for, in the language shown then, so the list can be made once; what
 * a board is made from one is written into the vault in that language, once (ADR-0272).
 */
export const STARTING_POINTS: readonly StartingPoint[] = [
  BLANK,
  {
    id: "budget",
    // The examples are held back (ADR-0564): not offered.
    feature: EXAMPLES_FEATURE,
    get label() {
      return translate("startingPoints.budget.name");
    },
    icon: "wallet",
    tone: "green",
    get description() {
      return translate("startingPoints.budget.description");
    },
    get boardName() {
      return translate("startingPoints.budget.name");
    },
    get blocks() {
      return [{
        kind: "note" as const,
        x: 0,
        y: 0,
        w: 360,
        h: 240,
        title: translate("startingPoints.budget.name"),
        text: translate("startingPoints.budget.text"),
      }];
    },
  },
  {
    id: "plan",
    // The examples are held back (ADR-0564): not offered.
    feature: EXAMPLES_FEATURE,
    get label() {
      return translate("startingPoints.plan.name");
    },
    icon: "calendar-days",
    tone: "blue",
    get description() {
      return translate("startingPoints.plan.description");
    },
    get boardName() {
      return translate("startingPoints.plan.name");
    },
    get blocks() {
      return [1, 2, 3, 4].map((week) => ({
        kind: "frame" as const,
        x: (week - 1) * 440,
        y: 0,
        w: 400,
        h: 520,
        title: translate("startingPoints.plan.week", { week }),
      }));
    },
  },
  {
    id: "mind-map",
    // Mind maps are held back for quality (ADR-0549): the starting point is not offered.
    feature: MIND_MAPS_FEATURE,
    get label() {
      return translate("startingPoints.mindMap.name");
    },
    icon: "mind-map",
    tone: "violet",
    get description() {
      return translate("startingPoints.mindMap.description");
    },
    get boardName() {
      return translate("startingPoints.mindMap.name");
    },
    // Shapes and elbowed lines, two branches on each side of the root (#1902), so Tab adds a
    // child on a branch's own side and Enter a sibling.
    get blocks() {
      const words = translate("startingPoints.mindMap.branch");
      return [
        {
          kind: "shape" as const,
          x: 0,
          y: 0,
          w: 160,
          h: 56,
          text: translate("startingPoints.mindMap.central"),
          style: MAP_ROOT_STYLE,
        },
        branch(-240, -72, words),
        branch(240, -72, words),
        branch(-240, 72, words),
        branch(240, 72, words),
      ];
    },
    links: [[0, 1, "left"], [0, 2, "right"], [0, 3, "left"], [0, 4, "right"]],
  },
  {
    id: "brainstorm",
    // The examples are held back (ADR-0564): not offered.
    feature: EXAMPLES_FEATURE,
    get label() {
      return translate("startingPoints.brainstorm.name");
    },
    icon: "lightbulb",
    tone: "amber",
    get description() {
      return translate("startingPoints.brainstorm.description");
    },
    get boardName() {
      return translate("startingPoints.brainstorm.name");
    },
    get blocks() {
      return [
        {
          kind: "frame" as const,
          x: 0,
          y: 0,
          w: 760,
          h: 520,
          title: translate("startingPoints.brainstorm.frame"),
        },
        sticky(40, 80, "", 0),
        sticky(280, 80, "", 0),
        sticky(520, 80, "", 0),
        sticky(40, 300, "", 0),
        sticky(280, 300, "", 0),
        sticky(520, 300, "", 0),
      ];
    },
  },
];

/**
 * The starting points a person is offered now: every one whose feature, if it names one, is not
 * held back (ADR-0421). A board made from a held one earlier keeps its blocks as stored.
 */
export function shownStartingPoints(): readonly StartingPoint[] {
  return STARTING_POINTS.filter((point) =>
    point.feature === undefined || pageFeatureIsOn(point.feature)
  );
}

/**
 * The starting point called `id`, or Blank for anything else, a held one included: a stale saved
 * state or an address that names an example held back (ADR-0564) makes a blank board.
 */
export function startingPoint(id: string): StartingPoint {
  return shownStartingPoints().find((point) => point.id === id) ?? BLANK;
}

/**
 * The starting point's blocks moved so the middle of all of them lands on `center`, on whole
 * pixels.
 */
export function centeredOn(blocks: readonly SampleBlock[], center: Point): SampleBlock[] {
  if (blocks.length === 0) return [];
  const left = Math.min(...blocks.map((block) => block.x));
  const top = Math.min(...blocks.map((block) => block.y));
  const right = Math.max(...blocks.map((block) => block.x + block.w));
  const bottom = Math.max(...blocks.map((block) => block.y + block.h));
  const dx = Math.round(center.x - (left + right) / 2);
  const dy = Math.round(center.y - (top + bottom) / 2);
  return blocks.map((block) => ({ ...block, x: block.x + dx, y: block.y + dy }));
}

/**
 * The commands that fill a board from `point`: its blocks, then its connectors. With
 * `center`, the blocks are placed around it, as on a board that is already open.
 */
export function startingCalls(
  point: StartingPoint,
  newBlockId: () => string,
  newConnectorId: () => string,
  center?: Point,
): CommandCall[] {
  const ids: string[] = [];
  const placed = center === undefined ? point.blocks : centeredOn(point.blocks, center);
  const blocks = sampleCalls({ name: point.boardName, blocks: placed }, () => {
    const id = newBlockId();
    ids.push(id);
    return id;
  });
  const links = (point.links ?? []).flatMap(([from, to, side]) => {
    const start = ids[from];
    const end = ids[to];
    if (start === undefined || end === undefined) return [];
    const branch = side === undefined
      ? {}
      : { fromAnchor: side, toAnchor: FACING[side], style: { shape: "elbowed" } };
    const input = { id: newConnectorId(), from: start, to: end, ...branch };
    return [{ command: "board.connector.add", input }];
  });
  return [...blocks, ...links];
}
