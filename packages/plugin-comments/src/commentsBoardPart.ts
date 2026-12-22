/**
 * @module
 * The comments plugin's part of one open board (ADR-0364): the board's comment threads on screen
 * (#208, ADR-0192). It takes the threads and the person's read points from the board's snapshot
 * and each patch (`loaded`, `patched`), places the pins again as the camera or a dragged block
 * moves (`moved`), starts a thread where the Comment tool is pressed (`pressed`), asks the core
 * which messages no other device holds yet (#943), and runs every change as a `board.comment.*`
 * command through its host. The pins, the panel and the Comments button read it from
 * `SHOWN_COMMENTS`, which it is set in as it is made, as its board loads and as the person acts on
 * it, so the board on screen is the one shown. The board makes one as it opens and closes it with the board; its comments are
 * made the first time they are asked for, once the board's id is known.
 *
 * ```mermaid
 * flowchart LR
 *   BOARD["loaded: snapshot, patched: patch"] --> PART["CommentsBoardPart"]
 *   SCENE["moved, pressed"] --> PART
 *   PART --> COMMENTS["BoardComments"]
 *   COMMENTS -->|"board.comment.*"| HOST["host.run"]
 *   PART -->|"board.sync"| UNSYNCED["UnsyncedWatch"]
 *   PART --> SHOWN["SHOWN_COMMENTS: pins, panel, button"]
 * ```
 */
import {
  type BoardPart,
  type BoardPartHost,
  type BoardSnapshot,
  centeredCamera,
  type DeviceStorage,
  deviceStorage,
  newItemId,
  type Point,
  type PresenceEntry,
  type PressTarget,
  useBoardStore,
} from "@notorious/app/plugin";
import type { BoardPatchView } from "@notorious/protocol";
import { formatCommentLink } from "@notorious/protocol/commentLink";
import { BoardComments } from "./boardComments.ts";
import type { StepDirection } from "./commentStepping.ts";
import { PANEL_GLIDE_MS } from "./commentModel.ts";
import { SHOWN_COMMENTS, type ShownCommentsStore } from "./commentShown.ts";
import { UnsyncedWatch } from "./unsyncedWatch.ts";

/**
 * Glides the board's view to put board point `point` in its middle, as a click in the Comments
 * panel does; nothing before the board is drawn or for a point that is not a number.
 */
function glideTo(host: BoardPartHost, point: Point): void {
  const camera = host.camera();
  if (camera === null || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
  host.glide(centeredCamera(camera, host.viewport(), point), PANEL_GLIDE_MS);
}

/**
 * One board's comments, as the comments plugin keeps them.
 */
export class CommentsBoardPart implements BoardPart {
  readonly #host: BoardPartHost;
  readonly #shown: ShownCommentsStore;
  readonly #storage: DeviceStorage | null;
  readonly #unsynced: UnsyncedWatch;
  #comments: BoardComments | null = null;
  /**
   * Everyone else on the board, as presence last said, who a message may mention.
   */
  #others: readonly PresenceEntry[] = [];

  constructor(
    host: BoardPartHost,
    shown: ShownCommentsStore = SHOWN_COMMENTS,
    storage: DeviceStorage | null = deviceStorage(),
  ) {
    this.#host = host;
    this.#shown = shown;
    this.#storage = storage;
    this.#unsynced = new UnsyncedWatch(
      () => host.call("board.sync", { board: host.board() }),
      (unsynced) => this.comments.setUnsynced(unsynced),
    );
    shown.set(this);
  }

  /**
   * The board's comments, made the first time they are asked for; the drafts the core kept for
   * the board arrive after that (ADR-0289).
   */
  get comments(): BoardComments {
    if (this.#comments !== null) return this.#comments;
    const host = this.#host;
    const comments = new BoardComments(host.board(), {
      view: () => host.scene?.() ?? null,
      surface: (element) => host.listenToSurface?.(element) ?? (() => {}),
      run: (command, input) => host.run?.(command, input) ?? Promise.resolve(false),
      follow: (href) => host.command?.("app.link.follow", { href }),
      me: () => host.own?.() ?? null,
      peers: () => this.#others.map((one) => ({ kind: one.kind, name: one.name })),
      newId: () => newItemId("m"),
      glideTo: (point) => glideTo(host, point),
      copyLink: (thread) => host.command?.("app.comment.copy_link", { thread }),
      step: (direction) =>
        host.command?.(direction === 1 ? "app.comment.next" : "app.comment.previous", {}),
    }, this.#storage);
    this.#comments = comments;
    void comments.restoreDrafts();
    return comments;
  }

  /**
   * The address of thread `thread` on this board (`notorious://boards/{board}/comments/{thread}`,
   * #1834), or null when the board has no such thread.
   */
  threadLink(thread: string): string | null {
    if (!this.comments.hasThread(thread)) return null;
    return formatCommentLink(this.#host.board(), thread) ?? null;
  }

  /**
   * The words a copied link to `thread` is titled by: the thread's first message cut short, or a
   * plain name for a thread with none.
   */
  threadName(thread: string): string {
    return this.comments.nameOf(thread);
  }

  /**
   * A link to thread `thread` on `board` is followed (#1834): on this board, with the thread
   * there, the pins are shown and the view glides to its pin and opens its card; true then, false
   * for another board or a thread that is not here.
   */
  followThread(board: string, thread: string): boolean {
    if (board !== this.#host.board() || !this.comments.hasThread(thread)) return false;
    useBoardStore.getState().setCommentsShown(true);
    this.#shown.set(this);
    this.comments.focus(thread);
    return true;
  }

  /**
   * Starts a comment (#208, #1901): pinned to `block` at its middle, to `connector` at the
   * middle of the line, at board point `at`, or in the middle of the view, its card open for
   * typing, with the pins shown first so the card is seen. A block that is not on the board
   * starts nothing.
   */
  add(block: string | undefined, at: Point | undefined, connector?: string): void {
    useBoardStore.getState().setCommentsShown(true);
    // The board the person acts on is the one on screen, whose comments the views draw.
    this.#shown.set(this);
    // A line takes the comment at its middle; a line the board does not draw starts nothing.
    if (connector !== undefined) {
      this.comments.composeOnConnector(connector);
      return;
    }
    const pinned = block === undefined
      ? undefined
      : this.#host.blocks().find((one) => one.id === block);
    if (block !== undefined && pinned === undefined) return;
    const view = this.#host.scene?.()?.visible() ?? null;
    const point = pinned !== undefined
      ? { x: pinned.x + pinned.w / 2, y: pinned.y + pinned.h / 2 }
      : at ?? (view === null ? null : { x: view.x + view.w / 2, y: view.y + view.h / 2 });
    if (point === null) return;
    this.comments.compose(point, pinned === undefined ? {} : { block: pinned.id });
  }

  /**
   * Steps to the next or previous comment thread in reading order (#1907): its card opens, the
   * view glides to its pin when that is offscreen, and the board's live region says which thread
   * it is, or that there is none. The pins are shown first, as starting a comment does.
   */
  step(direction: StepDirection, unread: boolean): void {
    const store = useBoardStore.getState();
    store.setCommentsShown(true);
    this.#shown.set(this);
    const words = this.comments.step(direction, unread, store.commentsResolvedShown);
    this.#host.announce?.(words);
  }

  /**
   * The board's whole snapshot: its threads and the person's read points.
   */
  loaded(snapshot: BoardSnapshot): void {
    this.#shown.set(this);
    this.comments.load(snapshot.comments ?? [], snapshot.commentReads ?? []);
    this.#unsynced.check();
  }

  /**
   * A change landed: pins follow their blocks and connectors, and a changed thread is drawn again.
   */
  patched(patch: BoardPatchView): void {
    const comments = this.comments;
    // The threads and the read points change together, so the pins are read once at the end.
    comments.hold(() => {
      comments.patch(patch.comments, patch.commentsRemoved);
      comments.patchReads(patch.commentReads);
    });
    if (patch.comments !== undefined) this.#unsynced.check();
    // A patch that touches blocks or lines moves the pins that sit on them.
    if (
      patch.blocks.length > 0 || patch.removed.length > 0 || patch.connectors.length > 0 ||
      patch.disconnected.length > 0
    ) comments.rearrange();
  }

  /**
   * Everyone else's presence, who a message may mention.
   */
  hear(others: readonly PresenceEntry[]): void {
    this.#others = others;
  }

  /**
   * The camera moved: the pins follow it.
   */
  moved(): void {
    this.#comments?.place();
  }

  /**
   * A drag drew blocks somewhere else: the pins read where the blocks are again and follow them.
   */
  arranged(): void {
    this.#comments?.rearrange();
  }

  /**
   * The Comment tool was pressed: a thread starts there, over the block or connector under it.
   */
  pressed(tool: "comment", point: Point, target: PressTarget): void {
    if (tool !== "comment") return;
    this.#shown.set(this);
    this.comments.compose(point, target);
  }

  /**
   * The board is closing: stop asking the core, and show its comments no more.
   */
  close(): void {
    this.#unsynced.close();
    this.#shown.clear(this);
  }
}

/**
 * Makes the comments plugin's part for one open board.
 */
export function commentsBoardPart(host: BoardPartHost): CommentsBoardPart {
  return new CommentsBoardPart(host);
}
