/**
 * @module
 *
 * The synthetic boards of the relationship format measurement (#1262). A board of any size is
 * planned from a seed: frames, some holding another frame, and between their blocks chains,
 * trees, hubs, a few cycles, blocks connected to nothing and some links across structures, each
 * connector with a look (solid or dashed, one arrow, two or none) and some with a label. The plan
 * is then written through the real `Board` and read back as the collaboration server reads a
 * whole board, so the measurement sees exactly what `board.block.read` answers an agent.
 *
 * ```mermaid
 * flowchart LR
 *   SEED["seed and size"] --> PLAN["planBoard: blocks and links"]
 *   PLAN --> BOARD["Board.addBlock, addConnector, stamps"]
 *   BOARD --> REPLY["blocks reply, as the server sends it"]
 *   REPLY --> ANSWER["readAnswer: the board.block.read answer"]
 * ```
 */
// A generated board holds shapes, the shapes plugin's kind, so its model joins first (ADR-0368).
import "../apps/desktop/plugins/modelJoin.ts";
import { readAnswer } from "@notorious/commands";
import { Board, seededRandom } from "@notorious/model";
import { type BlocksMessage, type ConnectorStyle, SHAPE_TYPES } from "@notorious/protocol";
import { newId } from "@notorious/vault";
import type { LinkDirection } from "./relationshipGraph.ts";
import {
  FRAME_WORDS,
  LINK_LABELS,
  NOTE_SENTENCES,
  OPENING_WORDS,
  SUBJECT_WORDS,
  TRAILING_WORDS,
} from "./relationshipWords.ts";
import { ArgumentOutOfRangeError, InvalidOperationError } from "@notorious/validation/errors";

/**
 * The kinds the synthetic boards hold.
 */
type PlannedKind = "sticky" | "note" | "shape" | "frame";

/**
 * One block of a planned board.
 */
interface PlannedBlock {
  readonly id: string;
  readonly kind: PlannedKind;
  readonly label: string;
  readonly text: string;
  readonly parent: string | null;
}

/**
 * One connector of a planned board.
 */
interface PlannedLink {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly direction: LinkDirection;
  readonly dashed: boolean;
  readonly label: string;
}

/**
 * A synthetic board: the reply a whole board read gets and the `board.block.read` answer made
 * from it.
 */
export interface SyntheticBoard {
  /**
   * The board itself, which the relationship index and its benchmark read and change (#1270).
   */
  readonly board: Board;
  readonly reply: BlocksMessage;
  /**
   * The value `board.block.read` answers, which the MCP gateway sends as its JSON text.
   */
  readonly answer: Readonly<Record<string, unknown>>;
}

/**
 * The sizes the measurement reports.
 */
export const BOARD_SIZES: readonly number[] = [100, 1_000, 10_000];

/**
 * The time the first id is made at, so the ids read as ones made in 2026.
 */
const FIRST_TIME = Date.UTC(2026, 8, 1);

/**
 * The seed every reported board is made from.
 */
export const DEFAULT_SEED = 1262;

/**
 * A planner's state: its random numbers, the ids and labels it has given and what it has planned.
 */
interface Planner {
  readonly random: () => number;
  readonly blocks: PlannedBlock[];
  readonly links: PlannedLink[];
  readonly labels: Set<string>;
  readonly pairs: Set<string>;
  made: number;
}

/**
 * An item of `list` picked by the planner's random numbers.
 */
function pick<Item>(planner: Planner, list: readonly Item[]): Item {
  const item = list[Math.floor(planner.random() * list.length)];
  if (item === undefined) throw new ArgumentOutOfRangeError({ message: "pick from an empty list" });
  return item;
}

/**
 * A whole number from `low` to `high`, both included.
 */
function between(planner: Planner, low: number, high: number): number {
  return low + Math.floor(planner.random() * (high - low + 1));
}

/**
 * The next id, a real ULID: the time a little after the last one and ten random bytes.
 */
function nextId(planner: Planner): string {
  planner.made++;
  return newId(FIRST_TIME + planner.made * 7_919, (bytes) => {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(planner.random() * 256);
    return bytes;
  });
}

/**
 * A label of two to twelve words that no other block on the board has.
 */
function uniqueLabel(planner: Planner, make: () => string): string {
  for (let attempt = 0; attempt < 40; attempt++) {
    const label = make();
    if (!planner.labels.has(label)) {
      planner.labels.add(label);
      return label;
    }
  }
  // A board this big has used most short labels: a count keeps the next one unique.
  const label = `${make()} ${planner.labels.size}`;
  planner.labels.add(label);
  return label;
}

/**
 * A block's label: a subject alone, or an action, a subject and sometimes how or when.
 */
function blockLabel(planner: Planner): string {
  return uniqueLabel(planner, () => {
    const subject = pick(planner, SUBJECT_WORDS);
    if (planner.random() < 0.12) return subject.charAt(0).toUpperCase() + subject.slice(1);
    const action = `${pick(planner, OPENING_WORDS)} ${subject}`;
    return planner.random() < 0.45 ? `${action} ${pick(planner, TRAILING_WORDS)}` : action;
  });
}

/**
 * A note's body: one to three short lines, or for one note in three a long note of several
 * paragraphs.
 */
function noteBody(planner: Planner): string {
  const long = planner.random() < 0.33;
  const count = long ? between(planner, 5, 14) : between(planner, 1, 3);
  const sentences = Array.from({ length: count }, () => pick(planner, NOTE_SENTENCES));
  return long ? sentences.join(between(planner, 0, 1) === 0 ? " " : "\n\n") : sentences.join("\n");
}

/**
 * Plans one content block in `parent`: about three stickies in five, a note in four and a shape
 * in seven.
 */
function planBlock(planner: Planner, parent: string | null): string {
  const roll = planner.random();
  const kind: PlannedKind = roll < 0.6 ? "sticky" : roll < 0.85 ? "note" : "shape";
  const label = blockLabel(planner);
  const id = nextId(planner);
  const text = kind === "note" ? noteBody(planner) : label;
  planner.blocks.push({ id, kind, label, text, parent });
  return id;
}

/**
 * How a connector looks, rolled: mostly a solid arrow, then dashed arrows, two-way arrows and
 * plain lines. A cycle's connectors always point one way.
 */
function rollLook(
  planner: Planner,
  oneWay: boolean,
): { readonly direction: LinkDirection; readonly dashed: boolean } {
  const roll = planner.random();
  if (roll < 0.72) return { direction: "forward", dashed: false };
  if (roll < 0.86 || oneWay) return { direction: "forward", dashed: true };
  if (roll < 0.94) return { direction: "both", dashed: false };
  return { direction: "none", dashed: false };
}

/**
 * Plans a connector from `from` to `to`, unless the two are the same block or already joined.
 */
function planLink(planner: Planner, from: string, to: string, oneWay = false): void {
  const pair = from < to ? `${from} ${to}` : `${to} ${from}`;
  if (from === to || planner.pairs.has(pair)) return;
  planner.pairs.add(pair);
  const look = rollLook(planner, oneWay);
  const label = planner.random() < 0.15 ? pick(planner, LINK_LABELS) : "";
  planner.links.push({ id: nextId(planner), from, to, ...look, label });
}

/**
 * The block at `index` of a structure's members.
 */
function member(members: readonly string[], index: number): string {
  const id = members[index];
  if (id === undefined) throw new ArgumentOutOfRangeError({ message: `no member ${index}` });
  return id;
}

/**
 * Plans one structure of blocks in `parent` and the connectors between them, and answers its
 * members.
 */
function planStructure(planner: Planner, parent: string | null): readonly string[] {
  const roll = planner.random();
  const size = roll < 0.3
    ? between(planner, 3, 8)
    : roll < 0.55
    ? between(planner, 5, 15)
    : roll < 0.65
    ? between(planner, 6, 16)
    : roll < 0.7
    ? between(planner, 3, 6)
    : between(planner, 1, 3);
  const members = Array.from({ length: size }, () => planBlock(planner, parent));
  if (roll < 0.3 || (roll >= 0.65 && roll < 0.7)) {
    // A chain, and closed into a cycle for one structure in twenty.
    const cycle = roll >= 0.65;
    for (let i = 1; i < size; i++) {
      planLink(planner, member(members, i - 1), member(members, i), cycle);
    }
    if (cycle) planLink(planner, member(members, size - 1), member(members, 0), true);
  } else if (roll < 0.55) {
    // A tree: each block below the root hangs from one of the blocks before it.
    const branching = between(planner, 2, 3);
    for (let i = 1; i < size; i++) {
      planLink(planner, member(members, Math.floor((i - 1) / branching)), member(members, i));
    }
  } else if (roll < 0.65) {
    // A hub: most spokes leave it, some come into it.
    for (let i = 1; i < size; i++) {
      const spoke = member(members, i);
      if (planner.random() < 0.6) planLink(planner, member(members, 0), spoke);
      else planLink(planner, spoke, member(members, 0));
    }
  }
  // The rest are blocks connected to nothing.
  return roll < 0.7 ? members : [];
}

/**
 * Plans the board's frames: one for about every forty blocks, at least two, one in five inside
 * an earlier frame at the top of the board.
 */
function planFrames(planner: Planner, count: number): readonly string[] {
  const frames: string[] = [];
  const topFrames: string[] = [];
  for (let i = 0; i < count; i++) {
    const nested = topFrames.length > 0 && planner.random() < 0.2;
    const parent = nested ? pick(planner, topFrames) : null;
    const label = uniqueLabel(planner, () => {
      const words = pick(planner, FRAME_WORDS);
      return planner.random() < 0.5 ? words : `${words}: ${pick(planner, SUBJECT_WORDS)}`;
    });
    const id = nextId(planner);
    planner.blocks.push({ id, kind: "frame", label, text: "", parent });
    frames.push(id);
    if (!nested) topFrames.push(id);
  }
  return frames;
}

/**
 * Plans a board of `count` blocks, frames included.
 */
function planBoard(count: number, seed: number): Planner {
  const planner: Planner = {
    random: seededRandom(seed),
    blocks: [],
    links: [],
    labels: new Set(),
    pairs: new Set(),
    made: 0,
  };
  const frames = planFrames(planner, Math.min(count, Math.max(2, Math.round(count / 40))));
  const connected: string[] = [];
  while (planner.blocks.length < count) {
    // About two structures in three go in a frame; the rest sit at the top of the board.
    const parent = planner.random() < 0.65 ? pick(planner, frames) : null;
    connected.push(...planStructure(planner, parent));
  }
  planner.blocks.length = count;
  const kept = new Set(planner.blocks.map((block) => block.id));
  const links = planner.links.filter((link) => kept.has(link.from) && kept.has(link.to));
  planner.links.length = 0;
  planner.links.push(...links);
  // Links across structures, about one for every twenty-five blocks.
  const ends = connected.filter((id) => kept.has(id));
  for (let i = 0; i < Math.round(count / 25) && ends.length > 1; i++) {
    planLink(planner, pick(planner, ends), pick(planner, ends));
  }
  return planner;
}

/**
 * Where each block sits: top-level items on a wide grid, a frame's blocks on a grid inside it.
 */
function placeOf(
  block: PlannedBlock,
  index: number,
): { readonly x: number; readonly y: number; readonly w: number; readonly h: number } {
  const size = block.kind === "frame"
    ? { w: 1_200, h: 900 }
    : block.kind === "note"
    ? { w: 320, h: 200 }
    : { w: 220, h: 180 };
  const column = index % 40;
  const row = Math.floor(index / 40);
  return { x: column * 260 + (block.parent === null ? 0 : 20), y: row * 220, ...size };
}

/**
 * The style fields a planned connector sets: elbowed, as board.connector.add makes a line,
 * dashed when it is, and caps for two arrows or none.
 */
function linkStyle(link: PlannedLink): Partial<ConnectorStyle> {
  return {
    shape: "elbowed",
    ...(link.dashed ? { stroke: "dashed" } : {}),
    ...(link.direction === "both" ? { startCap: "stealth" } : {}),
    ...(link.direction === "none" ? { endCap: "none" } : {}),
  };
}

/**
 * Writes the plan through the real board, with the stamps the server writes for each block.
 */
function writePlan(planner: Planner): Board {
  const board = Board.create();
  planner.blocks.forEach((block, index) => {
    board.addBlock({
      id: block.id,
      kind: block.kind,
      ...placeOf(block, index),
      title: block.kind === "frame" || block.kind === "note" ? block.label : "",
      text: block.text,
      ...(block.parent === null ? {} : { parent: block.parent }),
      ...(block.kind === "shape"
        ? { style: { shape: SHAPE_TYPES[index % 4] ?? "rectangle" } }
        : {}),
    });
    // Most blocks were made by a person, one in five by an agent.
    const by = index % 5 === 4
      ? { kind: "agent" as const, name: "Planner" }
      : { kind: "person" as const, name: "Sam" };
    board.stampChange(block.id, by, FIRST_TIME + index * 61_000, true);
    board.stampAuthor(block.id, by);
  });
  for (const link of planner.links) {
    board.addConnector(link.id, link.from, link.to, link.label, undefined, {
      style: linkStyle(link),
    });
  }
  board.commit("board.generated");
  return board;
}

/**
 * Makes the synthetic board of `count` blocks from `seed`, and reads it back whole as the
 * collaboration server and `board.block.read` do. The same size and seed always give the same
 * board, ids included.
 */
export function generateRelationshipBoard(count: number, seed = DEFAULT_SEED): SyntheticBoard {
  if (!Number.isInteger(count) || count < 2 || count > 100_000) {
    throw new ArgumentOutOfRangeError({ message: "a synthetic board has 2 to 100,000 blocks" });
  }
  const planner = planBoard(count, seed);
  const board = writePlan(planner);
  const reply: BlocksMessage = {
    type: "blocks",
    id: 1,
    board: nextId(planner),
    // The board's version: one change for each block and connector it was made with.
    seq: planner.blocks.length + planner.links.length,
    blocks: [...board.blocks().values()],
    connectors: [...board.connectors().values()],
  };
  const answer = readAnswer(reply, { board: () => undefined });
  if (!answer.ok) {
    throw new InvalidOperationError({ message: `the read was refused: ${answer.message}` });
  }
  return { board, reply, answer: answer.value };
}
