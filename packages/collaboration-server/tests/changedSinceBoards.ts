/**
 * @module
 * Devices that edit one board as the app does, for the tests of what changed since a point: every
 * edit goes through `applyOperations`, so it is signed and stamped, and devices sync by handing
 * each other their changes.
 */
import { Board, CrdtDocument } from "@notorious/model";
import type { BoardOperation, BoardPoint, ChangedPage, ChangedWriter } from "@notorious/protocol";
import { applyOperations } from "../src/applyOperations.ts";
import { changedSince } from "../src/changedSince.ts";
import { writeCommitMessage } from "../src/commitMessage.ts";

/**
 * Who asks what changed.
 */
export const SAM: ChangedWriter = { kind: "person", name: "Sam" };
/**
 * An agent that works on Sam's board.
 */
export const RESEARCH: ChangedWriter = { kind: "agent", name: "Research" };
/**
 * Another person on Sam's board.
 */
export const ANA: ChangedWriter = { kind: "person", name: "Ana" };

/**
 * A face emoji, two code units long, so an edit between them is refused only as it is applied.
 */
export const FACE = String.fromCodePoint(0x1f600);

/**
 * An edit that passes the first checks and is refused halfway: it types inside the emoji block
 * `id` starts with.
 */
export function cutsInHalf(id: string): BoardOperation {
  return { action: "insert", id, at: 1, text: "x" };
}

/**
 * The edit that adds a block with a text.
 */
export function added(
  id: string,
  x = 0,
  text = `text of ${id}`,
  kind: "note" | "sticky" = "note",
): BoardOperation {
  return { action: "add", block: { id, kind, x, y: 0, w: 200, h: 120, title: "", text } };
}

/**
 * One device's copy of a board. `replica` and `session` settle its peer id, so a history built
 * twice is the same twice.
 */
export class Device {
  readonly board: Board;
  #step = 0;

  constructor(board: Board) {
    this.board = board;
  }

  /**
   * A device with a new board holding `operations`, made by Sam.
   */
  static create(operations: readonly BoardOperation[], replica?: string, session = 1): Device {
    const document = CrdtDocument.create(replica, () => session);
    const device = new Device(Board.create(document));
    if (operations.length > 0) device.by(SAM, operations);
    return device;
  }

  /**
   * Another device with everything this one holds.
   */
  copy(replica?: string, session = 2): Device {
    const document = CrdtDocument.create(replica, () => session);
    document.import(this.board.document.exportSnapshot());
    return new Device(Board.open(document));
  }

  /**
   * Runs one command's edits as `writer`, and answers the edits that undo it.
   */
  by(
    writer: ChangedWriter,
    operations: readonly BoardOperation[],
    { note = null, restoring = false }: { note?: string | null; restoring?: boolean } = {},
  ): BoardOperation[] {
    this.#step += 1;
    const message = writeCommitMessage(writer, note, null, this.#step);
    return applyOperations(this.board, operations, message, writer, restoring);
  }

  /**
   * Takes in everything `other` holds.
   */
  takeFrom(other: Device): void {
    this.board.document.import(other.board.document.exportSnapshot());
  }

  /**
   * The point the board is at.
   */
  point(): BoardPoint {
    return { heads: this.board.document.frontiers(), at: 1 };
  }

  /**
   * What `self`'s list says since `point`, which the board must hold.
   */
  since(
    point: BoardPoint,
    self: ChangedWriter = SAM,
    page: { from?: number; count?: number; until?: BoardPoint | null } = {},
  ): ChangedPage {
    const { from = 0, count = 200, until = null } = page;
    const question = { point, until, taken: 2, self, from, count };
    const answer = changedSince(this.board.document, question);
    if (typeof answer === "string") throw new TypeError(`answered ${answer}`);
    return answer;
  }
}

/**
 * A page's rows as short lines, `writer: item kinds`, in the order they are listed.
 */
export function lines(page: ChangedPage): string[] {
  return page.rows.map(({ writer, item, kinds }) =>
    `${writer?.name ?? "nobody"}: ${item} ${kinds.join(" and ")}`
  );
}
