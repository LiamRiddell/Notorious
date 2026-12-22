/**
 * @module
 * The board's record as the side panel hands it to a view a plugin draws there (ADR-0378): the
 * readers of the board's history and activity, which call the Core API through the page's bridge,
 * a vault thread's messages (the AI agent plugin's Thread view, ADR-0382), and the board's own
 * read-only drawing of a past moment. A plugin's view never holds the bridge nor the board's
 * controller; it reads and draws through these ways alone, so the change log, the threads, the
 * person's undo and the board stay the core's whether the history plugin is on or off.
 */
import type { Bridge } from "../bridge.ts";
import type { BoardController } from "../boardController.ts";
import { ActivityFeed, HistoryReader, type PastFrame } from "../boardRecord.ts";
import { ThreadFeed } from "../threadFeed.ts";

/**
 * What a side panel view reads the board's record through.
 */
export interface BoardRecordPort {
  /**
   * A reader of the board's history (`replay.open`, `replay.timeline`, `replay.seek`), calling
   * `onFrame` with each moment it seeks. The view starts and stops it.
   */
  history(onFrame: (frame: PastFrame) => void): HistoryReader;
  /**
   * A reader of the board's activity, for where each agent's thread stands. The view starts and
   * stops it.
   */
  activity(): ActivityFeed;
  /**
   * A reader of the messages of vault thread `thread`, as its `thread/<id>` topic sends them. The
   * view starts and stops it.
   */
  thread(thread: string): ThreadFeed;
  /**
   * Draws the board as it was at `frame`, read only, in place of the live board.
   */
  showPast(frame: PastFrame): void;
  /**
   * Draws the live board again.
   */
  leavePast(): void;
}

/**
 * The record of `board` in `vault`, read through `bridge` and drawn by `controller`.
 */
export function boardRecordPort(
  bridge: Bridge,
  board: string,
  vault: string,
  controller: BoardController,
): BoardRecordPort {
  return {
    history: (onFrame) => new HistoryReader(bridge, board, onFrame),
    activity: () => new ActivityFeed(bridge, vault, board),
    thread: (thread) => new ThreadFeed(bridge, thread),
    showPast: (frame) => controller.showPast(frame.blocks, frame.connectors),
    leavePast: () => controller.leavePast(),
  };
}
