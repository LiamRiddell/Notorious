/**
 * @module
 * Where a Code Mode run's calls go (ADR-0413): the route a run's bindings hand the gateway's
 * command path, which rewrites each board message into the run's transaction or refuses it.
 */
import type { Command } from "@notorious/commands";
import type { ToolResult } from "./tools.ts";

/**
 * A message the gateway sends a board.
 */
export type BoardMessage = Readonly<Record<string, unknown>> & { readonly type: string };

/**
 * Where a Code Mode run's calls go (ADR-0413): each board message as it goes out, rewritten into
 * the run's transaction or refused, and each command that does not reach a board, refused or run.
 * A call with no route goes out as a tool call does.
 */
export interface CallRoute {
  /**
   * The message as it goes to `board`, or the refusal it gets instead.
   */
  board(board: string, message: BoardMessage): BoardMessage | ToolResult;
  /**
   * The refusal `command` gets before it runs, or null to run it.
   */
  command(command: Command): ToolResult | null;
}
