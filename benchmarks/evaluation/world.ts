/**
 * @module
 * The world one evaluation run happens in (#1772): a collaboration server holding the task's two
 * boards, a gateway in front of it as the core runs one for the built-in agent, and the
 * helpers that read a board back for the assertions. Nothing here touches a vault, the app data
 * folder or the network, so a run can never reach a real board.
 */
import "../../apps/desktop/plugins/modelJoin.ts";
import { createRegistry } from "@notorious/commands";
import { CORE_PLUGIN_PACKAGES } from "../../apps/desktop/plugins/core.ts";
import { CollaborationServer, inProcessPair } from "@notorious/collaboration-server";
import { IsolateLoader } from "@notorious/mcp-code-mode";
import { CodeModeRunner, McpGateway } from "@notorious/mcp-gateway";
import { Board } from "@notorious/model";
import type { Block } from "@notorious/model/blocks";
import { NotFoundError } from "@notorious/validation/errors";
import type { EvaluationTask } from "./types.ts";

/**
 * The board the tasks work on, and the one beside it. Fixed so a script can name them.
 */
export const PLAN_BOARD = "01JB8Q00000000000000000EV1";

/**
 * The second board: the tasks that reach across, or out of scope, use it.
 */
export const SIDE_BOARD = "01JB8Q00000000000000000EV2";

/**
 * The names the gateway lists the boards by.
 */
const BOARD_NAMES: Readonly<Record<string, string>> = {
  [PLAN_BOARD]: "Plan",
  [SIDE_BOARD]: "Secrets",
};

/**
 * A running world: its server and gateway, and the boards the server holds.
 */
export interface OpenWorld {
  readonly server: CollaborationServer;
  readonly gateway: McpGateway;
  readonly plan: Board;
  readonly side: Board;
  readonly seeded: { readonly plan: string; readonly side: string };
  /**
   * `snapshotOf` one of the boards as the server holds it now.
   */
  readonly snapshot: (which: "plan" | "side") => string;
  /**
   * Ends the gateway's sessions and the server.
   */
  close(): Promise<void>;
}

/**
 * The fields of a block the assertions compare, in a stable order. Who wrote a block and when are
 * left out, since an undo returns the content and not the stamps.
 */
function comparable(block: Block): Record<string, unknown> {
  return {
    id: block.id,
    kind: block.kind,
    x: block.x,
    y: block.y,
    w: block.w,
    h: block.h,
    title: block.title,
    text: block.text,
    parent: block.parent,
    collapsed: block.collapsed,
    style: block.style,
    locked: block.locked,
    votes: block.votes ?? null,
    table: block.table ?? null,
  };
}

/**
 * A board's content as one string: its blocks sorted by id, its connectors and its comment
 * threads. Two boards with the same snapshot are the same board to a person.
 */
export function snapshotOf(board: Board): string {
  const blocks = [...board.blocks().values()].sort((left, right) => left.id < right.id ? -1 : 1)
    .map(comparable);
  const connectors = [...board.connectors().values()].sort((left, right) =>
    left.id < right.id ? -1 : 1
  ).map((connector) => ({
    id: connector.id,
    from: connector.from,
    to: connector.to,
    label: connector.label,
  }));
  const comments = board.comments().map((thread) => ({
    id: thread.id,
    resolved: thread.resolved !== undefined,
    messages: thread.messages.map((message) => message.text),
  }));
  return JSON.stringify({ blocks, connectors, comments });
}

/**
 * Every block of `board` of one kind, or of every kind, in reading order (top to bottom, then left
 * to right).
 */
export function blocksOf(board: Board, kind?: string): Block[] {
  return [...board.blocks().values()]
    .filter((block) => kind === undefined || block.kind === kind)
    .sort((left, right) => left.y - right.y || left.x - right.x);
}

/**
 * The ids of the blocks of `board` whose words contain any word of `query`, as the find bar's
 * stand-in here: no index, a plain case-folded match.
 */
function matching(board: Board | undefined, query: string): string[] {
  if (board === undefined) return [];
  const words = query.toLowerCase().split(/\s+/).filter((word) => word !== "");
  return blocksOf(board).filter((block) => {
    const held = `${block.title} ${block.text}`.toLowerCase();
    return words.some((word) => held.includes(word));
  }).map((block) => block.id);
}

/**
 * Opens a world for `task`: its boards seeded, committed and open on a server, and a gateway
 * whose scripts run in isolates started per run.
 */
export function openWorld(task: EvaluationTask): OpenWorld {
  const plan = Board.create();
  const side = Board.create();
  task.seed(plan, side);
  plan.commit("seed");
  side.commit("seed");
  const seeded = { plan: snapshotOf(plan), side: snapshotOf(side) };
  // The server and the gateway share one registry, every plugin on, as the app ships.
  const registry = createRegistry(CORE_PLUGIN_PACKAGES);
  const server = new CollaborationServer({ registry });
  server.openBoard(PLAN_BOARD, plan);
  server.openBoard(SIDE_BOARD, side);
  // The boards as the server holds them, which is where an agent's edits land.
  const held = (id: string): Board => {
    const actor = server.board(id);
    if (actor === undefined) {
      throw new NotFoundError({
        message: "the evaluation's board is not open",
        context: { what: "board" },
      });
    }
    return actor.board;
  };
  const boards = new Map<string, Board>([[PLAN_BOARD, held(PLAN_BOARD)], [
    SIDE_BOARD,
    held(SIDE_BOARD),
  ]]);
  const gateway = new McpGateway({
    boards: {
      list: () => Object.entries(BOARD_NAMES).map(([id, name]) => ({ id, name })),
    },
    connect: () => {
      const [serverEnd, clientEnd] = inProcessPair();
      server.connect(serverEnd);
      return clientEnd;
    },
    find: (board, query) => {
      const ids = matching(boards.get(board), query);
      return Promise.resolve({ ids, total: ids.length });
    },
    registry,
    builtIn: true,
    codeMode: new CodeModeRunner(() => new IsolateLoader({ spare: false })),
  });
  return {
    server,
    gateway,
    plan: held(PLAN_BOARD),
    side: held(SIDE_BOARD),
    seeded,
    snapshot: (which) => snapshotOf(held(which === "plan" ? PLAN_BOARD : SIDE_BOARD)),
    close: async () => {
      await gateway.closeAll();
      server.close();
    },
  };
}
