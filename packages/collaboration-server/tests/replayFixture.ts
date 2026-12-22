/**
 * @module
 * Builds a board with a random history for the replay tests, and the board as it really was
 * after each change, to check every frame against.
 */
import { type Block, Board, type Connector, seededRandom } from "@notorious/model";
import type { BlockView, ConnectorView } from "@notorious/protocol";

/**
 * The board after one change.
 */
export interface BoardState {
  readonly blocks: ReadonlyMap<string, Block>;
  readonly connectors: ReadonlyMap<string, Connector>;
}

/**
 * A board's history bytes and its state after each change, `states[i]` after change `i`.
 */
export interface RandomHistory {
  readonly bytes: Uint8Array;
  readonly states: readonly BoardState[];
  readonly board: Board;
}

/**
 * A face emoji, outside the Basic Multilingual Plane, so text positions cross surrogate pairs.
 */
export const FACE = String.fromCodePoint(0x1f600);

/**
 * A Cyrillic letter that looks like a Latin a.
 */
const CYRILLIC_A = String.fromCodePoint(0x430);

/**
 * Adds a block of a random kind, inside a random frame now and then.
 */
function randomBlock(board: Board, random: () => number, step: number, id: string): void {
  const frames = [...board.blocks().values()].filter((block) => block.kind === "frame");
  const kind = random() < 0.2 ? "frame" : random() < 0.5 ? "sticky" : "note";
  const parent = kind === "frame" ? undefined : frames[Math.floor(random() * frames.length)]?.id;
  board.addBlock({
    id,
    kind,
    x: Math.floor(random() * 1000),
    y: Math.floor(random() * 1000),
    w: 100,
    h: 80,
    title: `T${step}`,
    text: random() < 0.5 ? "Flights: 2 x 640" : `a${FACE}b`,
    ...(parent === undefined ? {} : { parent }),
  });
}

/**
 * Makes one random edit: an add, a move, text typed or deleted with awkward characters, a fold,
 * a connector, a frame change or a removal. Throws when the board refuses it.
 */
function randomEdit(board: Board, random: () => number, step: number, next: () => number): void {
  const ids = [...board.blocks().keys()];
  const pick = () => ids[Math.floor(random() * ids.length)];
  const id = pick();
  const roll = random();
  if (id === undefined || roll < 0.25) {
    randomBlock(board, random, step, `b${next()}`);
    return;
  }
  // Each remaining share of the roll picks one kind of edit to the chosen block.
  const length = board.textLength(id);
  const other = pick();
  const frame = [...board.blocks().values()].find((block) => block.kind === "frame");
  if (roll < 0.45) board.moveBlock(id, Math.floor(random() * 1000), Math.floor(random() * 1000));
  else if (roll < 0.65) {
    const typed = random() < 0.5 ? "x" : `${FACE}${CYRILLIC_A}`;
    board.insertText(id, Math.floor(random() * (length + 1)), typed);
  } else if (roll < 0.72) board.deleteText(id, 0, Math.min(length, 2));
  else if (roll < 0.78) board.setCollapsed(id, random() < 0.5);
  else if (roll < 0.84 && other !== undefined && other !== id) {
    board.addConnector(`c${next()}`, id, other, "then");
  } else if (roll < 0.9) {
    board.setParent(id, frame === undefined || frame.id === id || random() < 0.3 ? null : frame.id);
  } else if (roll >= 0.9) board.removeBlock(id);
  else board.setTitle(id, `T${step}`);
}

/**
 * Makes `changes` random commits (after the board's creation) by people and agents.
 */
export function randomHistory(changes: number, seed = 7): RandomHistory {
  const random = seededRandom(seed);
  const board = Board.create();
  const states: BoardState[] = [{ blocks: board.blocks(), connectors: board.connectors() }];
  let counter = 0;
  const next = () => counter++;
  for (let step = 0; step < changes; step++) {
    const before = board.document.changeCount();
    try {
      randomEdit(board, random, step, next);
    } catch {
      // A random edit the board refuses (a frame into its own child) becomes a rename.
      const id = [...board.blocks().keys()][0];
      if (id !== undefined) board.setTitle(id, `skip ${step}`);
    }
    const kind = random() < 0.5 ? "person" : "agent";
    const name = kind === "person" ? "Ana" : "Bot";
    board.commit(JSON.stringify({ author: { kind, name }, note: `step ${step}` }));
    // An edit that set a value to what it already was makes no change, so no state either.
    if (board.document.changeCount() > before) {
      states.push({ blocks: board.blocks(), connectors: board.connectors() });
    }
  }
  return { bytes: board.document.exportSnapshot(), states, board };
}

/**
 * A state's blocks and connectors as frames carry them, sorted by id.
 */
export function viewOf(state: BoardState): { blocks: BlockView[]; connectors: ConnectorView[] } {
  const byId = (left: { id: string }, right: { id: string }) => left.id < right.id ? -1 : 1;
  return {
    blocks: [...state.blocks.values()].sort(byId),
    connectors: [...state.connectors.values()].sort(byId),
  };
}
