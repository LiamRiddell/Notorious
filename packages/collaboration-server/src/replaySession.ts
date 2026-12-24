/**
 * @module
 * One replay session: a playhead moving over a replay index, and the frames it sends. The
 * first frame is the whole board at the playhead; each later frame is only what differs from
 * the frame before, found from the changes between the two points, so dragging the playhead
 * one change costs the blocks that change touched, in either direction. A jump that changes
 * more than `FULL_FRAME_BLOCKS` blocks sends the whole board instead.
 *
 * ```mermaid
 * flowchart LR
 *   SEEK["Seek"] --> RESOLVE["Resolve the playhead<br/>to a point"]
 *   RESOLVE --> RANGE["Changes between the last<br/>frame's point and this one"]
 *   RANGE -->|"few blocks"| PATCH["Patch: those blocks,<br/>their frames and children"]
 *   RANGE -->|"most of the board"| FULL["Full frame"]
 * ```
 */
import type {
  BlockView,
  ConnectorView,
  Playhead,
  ReplayComparedReply,
  ReplayFrameReply,
} from "@notorious/protocol";
import type { HistoryBlock } from "@notorious/model";
import type { ReplayIndex } from "./replayIndex.ts";
import { sameFields } from "./sameFields.ts";

/**
 * The most blocks a patch carries; a jump that touches more sends the whole board.
 */
export const FULL_FRAME_BLOCKS = 5_000;

/**
 * A frame without the request's id and session, which the worker adds.
 */
export type FrameContent = Omit<ReplayFrameReply, "type" | "id" | "session">;

/**
 * A comparison without the request's id and session.
 */
export type ComparisonContent = Omit<ReplayComparedReply, "type" | "id" | "session">;

/**
 * A playhead over one board's history.
 */
export class ReplaySession {
  readonly board: string;
  readonly index: ReplayIndex;
  /**
   * The point the last frame showed, or null before the first frame.
   */
  #shown: number | null = null;
  #seq = 0;

  constructor(board: string, index: ReplayIndex) {
    this.board = board;
    this.index = index;
  }

  /**
   * Moves the playhead and answers the frame that takes the client's last frame there, or with
   * `full` the whole board at the playhead, for a client that missed a frame or joined late.
   */
  seek(playhead: Playhead, full = false): FrameContent {
    const { index: point, clamped } = this.index.resolve(playhead);
    const shown = this.#shown;
    let touched = shown === null || full ? null : this.#affected(shown, point);
    if (touched !== null && touched.blocks.size > FULL_FRAME_BLOCKS) touched = null;
    this.#shown = point;
    this.#seq++;
    const head = {
      seq: this.#seq,
      index: point,
      time: this.index.timeOf(point),
      clamped,
    };
    return touched === null
      ? { ...head, full: true, ...this.#whole(point) }
      : { ...head, full: false, ...this.#patch(point, touched) };
  }

  /**
   * How the board differs between two playheads, by block id, each list sorted. A block is
   * moved when its place changed, and changed when any other field did (#836): its kind, size,
   * title, text and how it is formatted, parent as stored, style, rotation, flips, lock, stacking
   * key, layer, tags, link, board link target, fold, frame options, points or picture.
   */
  compare(from: Playhead, to: Playhead): ComparisonContent {
    // Only blocks the changes between touched can differ, so only those are looked at.
    const start = this.index.resolve(from).index;
    const end = this.index.resolve(to).index;
    const added: string[] = [];
    const removed: string[] = [];
    const moved: string[] = [];
    const changed: string[] = [];
    for (const id of this.index.touchedBetween(start, end).blocks) {
      const before = this.index.fieldsAt(id, start);
      const after = this.index.fieldsAt(id, end);
      if (before === null && after === null) continue;
      if (before === null) {
        added.push(id);
        continue;
      }
      if (after === null) {
        removed.push(id);
        continue;
      }
      if (before.x !== after.x || before.y !== after.y) moved.push(id);
      if (this.#edited(id, start, end, before, after)) changed.push(id);
    }
    return {
      from: start,
      to: end,
      added: added.sort(),
      removed: removed.sort(),
      moved: moved.sort(),
      changed: changed.sort(),
    };
  }

  /**
   * Whether a block that exists at both points differs in anything but its place: any of its
   * fields, compared whole, its text or how that is formatted. The text is read only when the
   * changes between edited it, so comparing a moved note does not rebuild its text twice.
   */
  #edited(
    id: string,
    start: number,
    end: number,
    before: HistoryBlock,
    after: HistoryBlock,
  ): boolean {
    const { x: _beforeX, y: _beforeY, ...beforeFields } = before;
    const { x: _afterX, y: _afterY, ...afterFields } = after;
    if (!sameFields(beforeFields, afterFields)) return true;
    if (!sameFields(this.index.formatAt(id, start), this.index.formatAt(id, end))) return true;
    return this.index.textEditedBetween(id, start, end) &&
      this.index.textAt(id, start) !== this.index.textAt(id, end);
  }

  /**
   * The blocks and connectors whose frame may differ between two points: those the changes
   * between touched, the frames above them and the blocks inside them (a frame's removal or a
   * loop of frames changes how its children settle), and every connector attached to them.
   */
  #affected(from: number, to: number): { blocks: Set<string>; connectors: Set<string> } {
    const touched = this.index.touchedBetween(from, to);
    const blocks = new Set(touched.blocks);
    const connectors = new Set(touched.connectors);
    if (blocks.size > FULL_FRAME_BLOCKS) return { blocks, connectors };
    // Each point's walks share what they passed, so a long chain of frames above many touched
    // blocks is walked once at each point rather than once for each block.
    const passedFrom = new Set<string>();
    const passedTo = new Set<string>();
    for (const id of touched.blocks) {
      for (const frame of this.index.framesAbove(id, from, passedFrom)) blocks.add(frame);
      for (const frame of this.index.framesAbove(id, to, passedTo)) blocks.add(frame);
      for (const child of this.index.childrenOf(id)) blocks.add(child);
    }
    for (const id of blocks) {
      for (const connector of this.index.connectorsOf(id)) connectors.add(connector);
    }
    return { blocks, connectors };
  }

  #whole(point: number): Pick<FrameContent, "blocks" | "removed" | "connectors" | "disconnected"> {
    const ids = this.index.ids();
    const blocks: BlockView[] = [];
    const connectors: ConnectorView[] = [];
    for (const id of ids.blocks) {
      const block = this.index.blockAt(id, point);
      if (block !== null) blocks.push(block);
    }
    for (const id of ids.connectors) {
      const connector = this.index.connectorAt(id, point);
      if (connector !== null) connectors.push(connector);
    }
    return { blocks, removed: [], connectors, disconnected: [] };
  }

  #patch(
    point: number,
    affected: { blocks: Set<string>; connectors: Set<string> },
  ): Pick<FrameContent, "blocks" | "removed" | "connectors" | "disconnected"> {
    const blocks: BlockView[] = [];
    const removed: string[] = [];
    const connectors: ConnectorView[] = [];
    const disconnected: string[] = [];
    for (const id of affected.blocks) {
      const block = this.index.blockAt(id, point);
      if (block === null) removed.push(id);
      else blocks.push(block);
    }
    for (const id of affected.connectors) {
      const connector = this.index.connectorAt(id, point);
      if (connector === null) disconnected.push(id);
      else connectors.push(connector);
    }
    return { blocks, removed, connectors, disconnected };
  }
}
