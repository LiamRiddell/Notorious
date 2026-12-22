/**
 * @module
 * A stand-in for the board the presence plugin's part lives with, for its tests: a camera at the
 * origin over an 800 by 600 window, a clock the test moves, and a record of every presence sent,
 * glide made, message said and cursor redraw asked for.
 */
import { messageText } from "@notorious/app/plugin";
import type {
  BoardPartHost,
  Camera,
  PluginPort,
  Point,
  PresenceEntry,
} from "@notorious/app/plugin";
import { PresenceBoardPart } from "../src/presenceBoardPart.ts";
import { PresenceShownStore } from "../src/presenceShown.ts";
import { pluginPortStandIn } from "#plugin-port";

/**
 * Edits to the selection that change nothing, for a port whose handler edits no selection.
 */
const NO_SELECTION_EDITS: PluginPort["selectionEdits"] = {
  unlocked: () => ({ free: [], locked: 0 }),
  changeable: () => [],
  write: () => Promise.resolve(null),
  lockedHint: () => "",
};

/**
 * What a stand-in board recorded, and the knobs a test turns.
 */
export interface StandInBoard {
  readonly host: BoardPartHost;
  readonly said: string[];
  readonly glides: Camera[];
  /**
   * How many times presence was sent, and the cursors redrawn.
   */
  sends: number;
  redraws: number;
  clock: number;
  pointer: Point | null;
  camera: Camera | null;
  busy: boolean;
  bringing: boolean;
}

/**
 * A stand-in board for the person `session`, named Sam.
 */
export function standInBoard(session = "s1"): StandInBoard {
  const board: StandInBoard = {
    said: [],
    glides: [],
    sends: 0,
    redraws: 0,
    clock: 0,
    pointer: null,
    camera: { x: 0, y: 0, zoom: 1 },
    busy: false,
    bringing: true,
    // The host reads and records through the board, so a test turns a knob and sees the part.
    host: {
      now: () => board.clock,
      send: () => void (board.sends += 1),
      self: () => ({ session, name: "Sam" }),
      board: () => "01JB8Q00000000000000000BRD",
      blocks: () => [],
      selection: () => [],
      say: (message) => void board.said.push(messageText(message)),
      call: () => new Promise<never>(() => {}),
      camera: () => board.camera,
      viewport: () => ({ width: 800, height: 600 }),
      glide: (camera) => {
        board.glides.push(camera);
        board.camera = camera;
      },
      blockRect: () => undefined,
      pointer: () => board.pointer,
      menuPoint: () => board.camera === null ? null : { x: 400, y: 300 },
      toWindow: (at) => ({ x: at.x + 10, y: at.y + 20 }),
      busy: () => board.busy,
      allowsBringing: () => board.bringing,
      redrawCursors: () => void (board.redraws += 1),
    },
  };
  return board;
}

/**
 * A part over a stand-in board, with its shown presence and the port its handlers see.
 */
export interface StandInPart {
  readonly board: StandInBoard;
  readonly shown: PresenceShownStore;
  readonly part: PresenceBoardPart;
  readonly port: PluginPort;
}

/**
 * A part over a stand-in board, with a shown presence of its own, and a port its handlers see.
 */
export function standInPart(session = "s1"): StandInPart {
  const board = standInBoard(session);
  const shown = new PresenceShownStore();
  const part = new PresenceBoardPart(board.host, shown);
  // The rest of the port is the board's, which the presence plugin's handlers never reach.
  const port: PluginPort = pluginPortStandIn({
    part: (plugin) => plugin === "presence" ? part : undefined,
    selectionEdits: NO_SELECTION_EDITS,
  });
  return { board, shown, part, port };
}

/**
 * Someone else on the board, a person unless `kind` says agent, with `fields` added.
 */
export function someone(
  session: string,
  fields: Partial<PresenceEntry> = {},
): PresenceEntry {
  return { session, name: session, kind: "person", cursor: null, selection: [], ...fields };
}
