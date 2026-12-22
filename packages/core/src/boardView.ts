/**
 * @module
 * The person's view of one open board, kept in the core: a collaboration client with a
 * replica of the board, and the patches the page draws from. The page holds no CRDT of its
 * own (docs/architecture/canvas.md): it is sent the whole board once, then only the blocks
 * and connectors each batch of changes touched.
 *
 * ```mermaid
 * flowchart LR
 *   ACTOR["Board actor<br/>(board worker)"] -->|"changes, with the blocks touched"| REPLICA["Core replica"]
 *   REPLICA -->|"those blocks as they now are"| PATCH["Patch"]
 *   PATCH -->|"bridge"| PAGE["Page: canvas"]
 *   PAGE -->|"run, history, presence"| ACTOR
 * ```
 */
import { agentStepsOf, changedByAgentsOf, changedByOthers, removersOf } from "./patchWriters.ts";
import type { CollaborationClient } from "@notorious/collaboration-server";
import {
  type Block,
  blockDefinition,
  type Board,
  boardChangesSince,
  boardVersion,
  type Connector,
  type CrdtVersion,
  foreignBlock,
  foreignBlocks,
  freeInTurn,
  settleParents,
} from "@notorious/model";
import {
  type BoardBackgroundName,
  type CommentReadPoints,
  type CommentThread,
  type HistoryDepth,
  type Layer,
  type LockDetails,
  type PresenceEntry,
  ProtocolError,
  sameAnchor,
  sameConnectorStyle,
  sameLabels,
  sameTarget,
  sameWaypoints,
  type ServerMessage,
  type StartView,
  type Tag,
  type VoteState,
} from "@notorious/protocol";
import type { NoteWorkedOut, SolvePriority } from "@notorious/solve-engine";
import { isExpected } from "@notorious/validation/errors";
import { yieldToEventLoop } from "@notorious/common";
import { logFailure } from "./failureLog.ts";
import type { BoardEvent, BoardPatch, NoteResults } from "./boardEvents.ts";

export type { BoardEvent, BoardPatch, NoteResults };

/**
 * How long a view waits for the board to send a change it answered before going on without
 * it.
 */
export const CATCH_UP_TIMEOUT_MS = 5_000;

/**
 * Resolves once `client` holds the change numbered `seq` on `board`: true when it arrived,
 * false when `timeoutMs` passed first. A board answers a write before it sends the change the
 * write made, so a reader that wants the board as the write left it waits for this.
 */
export function changeArrived(
  client: Pick<CollaborationClient, "seq" | "listen">,
  board: string,
  seq: number,
  timeoutMs: number = CATCH_UP_TIMEOUT_MS,
): Promise<boolean> {
  if (client.seq(board) >= seq) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = (arrived: boolean) => {
      clearTimeout(timer);
      stop();
      resolve(arrived);
    };
    const timer = setTimeout(() => done(false), Math.max(0, timeoutMs));
    const stop = client.listen((message) => {
      if (message.type === "changes" && message.board === board && message.seq >= seq) {
        done(true);
      }
    });
  });
}

/**
 * The whole board, as the page is first sent it.
 */
export interface BoardSnapshot {
  readonly board: string;
  readonly seq: number;
  readonly blocks: readonly Block[];
  readonly connectors: readonly Connector[];
  readonly locks: readonly LockDetails[];
  readonly presence: readonly PresenceEntry[];
  /**
   * The board's open dot vote as the person sees it (#1010), or null when none is open.
   */
  readonly vote: VoteState | null;
  /**
   * The person's own session, so the page can tell its own cursor and locks from others'.
   */
  readonly session: string;
  /**
   * The Solve results of every note worked out so far; the rest follow as events.
   */
  readonly results: readonly NoteResults[];
  /**
   * How many of the person's own changes can be undone and redone, as the last write left it,
   * so a board opened again shows Undo and Redo right at once.
   */
  readonly history: HistoryDepth;
  /**
   * The board's start view (ADR-0088), or null for none.
   */
  readonly startView: StartView | null;
  /**
   * The board's background (#222, ADR-0254): the name of one of eleven, or null for the theme's
   * own ground.
   */
  readonly background: BoardBackgroundName | null;
  /**
   * The board's tags (ADR-0123), in name order.
   */
  readonly tags: readonly Tag[];
  /**
   * The board's layers (ADR-0134), from the bottom up, Default among them.
   */
  readonly layers: readonly Layer[];
  /**
   * The board's comment threads (ADR-0192), oldest first.
   */
  readonly comments: readonly CommentThread[];
  /**
   * How far the person has read each thread (#209, ADR-0188); empty for an agent, which has no
   * read state, and for a board nobody has read.
   */
  readonly commentReads: CommentReadPoints;
}

/**
 * The Solve pool as a board view uses it (ADR-0160).
 */
export interface Solve {
  /**
   * Works out a note's text as soon as `priority` says: its lines' results and its Total, or
   * null when a newer text of it overtook this one.
   */
  work(note: string, text: string, priority: SolvePriority): Promise<NoteWorkedOut | null>;
  /**
   * Moves a note still waiting to be worked out up to `priority`.
   */
  prioritize(note: string, priority: SolvePriority): void;
  /**
   * Whether Solve is on (#1564): while it is off a view sends no note to be worked out and a
   * note's editor is offered nothing. Always on when left out.
   */
  isOn?(): boolean;
}

/**
 * The part of the board on the person's screen, in board units.
 */
export interface ViewArea {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * Whether any of a block lies in `area`, its edges included.
 */
export function inArea(block: ViewArea, area: ViewArea): boolean {
  return block.x <= area.x + area.w && block.x + block.w >= area.x &&
    block.y <= area.y + area.h && block.y + block.h >= area.y;
}

/**
 * What a note's priority reads of a block: where it lies, and whether it is collapsed.
 */
export interface PlacedBlock extends ViewArea {
  readonly collapsed?: boolean;
}

/**
 * How soon a note nobody is typing in is worked out (ADR-0160): soon when it is in the part of
 * the board on the person's screen, after the rest otherwise or before their screen is known. A
 * collapsed note is always after the rest, on screen or not: its header shows only a summary, and
 * the page says it costs nothing while someone types elsewhere (collapsible-cards.md).
 */
export function untypedPriority(block: PlacedBlock, area: ViewArea | null): SolvePriority {
  if (block.collapsed === true) return "background";
  return area !== null && inArea(block, area) ? "visible" : "background";
}

/**
 * How soon a text that arrived in a change is worked out: now when someone is typing it or an
 * agent is writing it, after the rest when its note is collapsed, since nobody sees its text or is
 * waiting on its answer, which still comes so its summary and Total stay current (ADR-0160).
 */
export function changedPriority(block: PlacedBlock): SolvePriority {
  return block.collapsed === true ? "background" : "typing";
}

/**
 * The notes of `waiting` that now lie in `area`, which move ahead of the rest; a note the board
 * no longer has, and a collapsed one, which stays behind the rest, are left out.
 */
export function waitingInArea(
  waiting: Iterable<string>,
  blockOf: (id: string) => PlacedBlock | undefined,
  area: ViewArea,
): string[] {
  return [...waiting].filter((id) => {
    const block = blockOf(id);
    return block !== undefined && block.collapsed !== true && inArea(block, area);
  });
}

/**
 * Whether two connectors are the same.
 */
function sameConnector(left: Connector, right: Connector): boolean {
  return sameTarget(left.from, right.from) && sameTarget(left.to, right.to) &&
    left.label === right.label && sameLabels(left.labels, right.labels) &&
    sameWaypoints(left.waypoints, right.waypoints) &&
    sameAnchor(left.fromAnchor, right.fromAnchor) && sameAnchor(left.toAnchor, right.toAnchor) &&
    sameConnectorStyle(left.style, right.style) && left.locked === right.locked &&
    left.lockedBy?.kind === right.lockedBy?.kind && left.lockedBy?.name === right.lockedBy?.name;
}

/**
 * The comment messages (as `thread/message`) of `replica` that every one of `versions` lacks,
 * each version being what another device last said it had read: a message is synced once any
 * other device holds it. Empty with no version, and for a version whose history cannot be read,
 * since a label that cannot be proved is not shown (ADR-0229).
 */
export function unsyncedEverywhere(replica: Board, versions: readonly Uint8Array[]): string[] {
  let unsynced: string[] | null = null;
  for (const version of versions) {
    const missing = replica.unsyncedMessages(version);
    if (missing === null) return [];
    const lacking: ReadonlySet<string> = new Set(missing);
    unsynced = unsynced === null ? missing : unsynced.filter((key) => lacking.has(key));
  }
  return unsynced ?? [];
}

/**
 * The longest one slice of a board's block read holds the core's thread, in milliseconds, before
 * it lets other messages run (#1531).
 */
export const READ_SLICE_MS = 8;

/**
 * How many times a sliced read starts again for a change that arrived before the board is read
 * whole at once.
 */
export const MOST_READ_RESTARTS = 3;

/**
 * A commit of a batch as the server describes it: who made it, its note and the blocks it touched.
 */
type Commit = {
  readonly session: string;
  readonly note: string | null;
  readonly blocks: readonly string[];
};

/**
 * The blocks a batch's patch has read so far: those added or changed, and those removed.
 */
type Found = { readonly blocks: Block[]; readonly removed: string[] };

/**
 * The most blocks a batch may touch for its patch to be made in one turn; a batch that touches
 * more is read in slices (#1532).
 */
export const SLICED_PATCH_BLOCKS = 64;

/**
 * Resolves on the thread's next turn, after the messages waiting have run.
 */
function nextTurn(): Promise<void> {
  return yieldToEventLoop();
}

/**
 * One open board, as the person's client sees it.
 */
export class BoardView {
  readonly board: string;
  readonly client: CollaborationClient;
  readonly #replica: Board;
  #connectors: Map<string, Connector>;
  /**
   * The board's start view as the page was last told it (ADR-0088), as JSON text to compare.
   */
  #startView: string;
  /**
   * The board's background as the page was last told it (#222), as JSON text to compare.
   */
  #background: string;
  /**
   * The board's tags as the page was last told them (ADR-0123), each as JSON text by id.
   */
  #tags: ReadonlyMap<string, string>;
  /**
   * The board's layers as the page was last told them (ADR-0134), as JSON text to compare.
   */
  #layers: string;
  /**
   * The board's comment threads as the page was last told them (ADR-0192), each as JSON text by
   * id, and the version of the replica then, so a batch that touched no comment reads none.
   */
  #comments: ReadonlyMap<string, string>;
  #commentVersion: CrdtVersion;
  /**
   * The person's read points as the page was last told them, as JSON text.
   */
  #reads: string;
  readonly #stop: () => void;
  /**
   * Set once the view is closed: a sliced read under way stops at its next slice.
   */
  #closed = false;
  readonly #emit: (event: BoardEvent) => void;
  readonly #solve: Solve;
  /**
   * Each note's text as last worked out, so only a changed text is worked out again.
   */
  readonly #texts = new Map<string, string>();
  readonly #results = new Map<string, NoteWorkedOut>();
  /**
   * The notes sent to be worked out and not yet answered, which a new view can move up.
   */
  readonly #waiting = new Set<string>();
  /**
   * The part of the board on the person's screen, as their presence last said, or null before
   * it has said.
   */
  #area: ViewArea | null = null;
  /**
   * The person's undo and redo depth on this board, as the last answer to a write said.
   */
  #history: HistoryDepth = { undo: 0, redo: 0 };
  /**
   * The board's blocks as last read whole, with the replica's version then (#1443). The replica
   * changes only by the board's changes it imports, each of which moves its version, so a
   * snapshot of a board nothing changed since (the person switching back to it) sends these again
   * rather than reading every block from the CRDT, about 25 ms for 1,000 blocks.
   */
  #wholeBlocks: { readonly version: string; readonly blocks: readonly Block[] } | null = null;
  /**
   * The sliced read of the blocks under way, which every caller shares (#1531).
   */
  #reading: Promise<readonly Block[]> | null = null;
  /**
   * The patches being made in slices, in order, and how many are waiting (#1532).
   */
  #patched: Promise<void> = Promise.resolve();
  #patching = 0;

  /**
   * Whether a session is one the core has held for the person, on any board (#620).
   */
  readonly #ownSession: (session: string) => boolean;

  constructor(
    board: string,
    client: CollaborationClient,
    replica: Board,
    emit: (event: BoardEvent) => void,
    solve: Solve,
    ownSession: (session: string) => boolean = () => false,
  ) {
    this.board = board;
    this.#ownSession = ownSession;
    this.client = client;
    this.#replica = replica;
    this.#emit = emit;
    this.#solve = solve;
    this.#connectors = replica.connectors();
    this.#startView = JSON.stringify(replica.startView());
    this.#background = JSON.stringify(replica.background());
    this.#tags = tagTexts(replica.tags());
    this.#layers = JSON.stringify(replica.layers());
    this.#comments = threadTexts(replica.comments());
    this.#commentVersion = boardVersion(replica.document);
    this.#reads = JSON.stringify(this.#readPoints());
    this.#stop = client.listen((message) => {
      // A part of a large update (ADR-0495) carries no commits: its blocks are told with the last.
      if (message.type === "changes" && message.commits.length === 0) return;
      if (message.type === "changes" && message.board === this.board && this.#sliced(message)) {
        this.#patchLater(message.seq, message.commits, emit);
        return;
      }
      const event = this.#eventFor(message);
      if (event !== null) emit(event);
    });
    // The blocks are read a slice at a time after the view is made (#1531), then worked out.
    this.#readWhole().then(
      (blocks) => {
        for (const block of blocks) this.#work(block, this.#unedited(block));
      },
      (error: unknown) => logFailure(error),
    );
  }

  /**
   * The replica's version as text, to tell whether it moved.
   */
  #versionText(): string {
    return JSON.stringify(boardVersion(this.#replica.document));
  }

  /**
   * Every block of the board as `#blocks` reads it, but a slice of about `READ_SLICE_MS` at a time
   * with a turn of the thread between, so opening a large board never holds the core's thread
   * (#1531). A change that arrives between slices starts the read again from the new version; a
   * board that changes under `MOST_READ_RESTARTS` reads in a row is read whole, once.
   */
  #readWhole(): Promise<readonly Block[]> {
    const whole = this.#wholeBlocks;
    if (whole !== null && whole.version === this.#versionText()) {
      return Promise.resolve(whole.blocks);
    }
    // One read at a time: a second caller waits for the read under way.
    if (this.#reading !== null) return this.#reading;
    const reading = this.#readUntilSettled().then(
      (blocks) => {
        this.#reading = null;
        return blocks;
      },
      (error: unknown) => {
        this.#reading = null;
        throw error;
      },
    );
    this.#reading = reading;
    return reading;
  }

  /**
   * Reads the blocks in slices until a read finishes with no change landing during it.
   */
  async #readUntilSettled(): Promise<readonly Block[]> {
    for (let attempt = 0; attempt <= MOST_READ_RESTARTS; attempt++) {
      // A closed view's replica is freed as the view closes (#1533): nothing more is read of it.
      if (this.#closed) return [];
      const version = this.#versionText();
      if (this.#wholeBlocks?.version === version) return this.#wholeBlocks.blocks;
      await nextTurn();
      const read = await this.#readSliced(version);
      if (read === null) continue;
      this.#wholeBlocks = { version, blocks: read };
      return read;
    }
    return this.#blocks();
  }

  /**
   * Reads every block in slices, or answers null as soon as the replica moved past `version`.
   */
  async #readSliced(version: string): Promise<readonly Block[] | null> {
    const ids = this.#replica.blockIds();
    const known = new Map<string, Block>();
    const foreign: Block[] = [];
    let at = 0;
    while (at < ids.length) {
      await nextTurn();
      if (this.#closed || this.#versionText() !== version) return null;
      const deadline = performance.now() + READ_SLICE_MS;
      while (at < ids.length) {
        const id = ids[at++] ?? "";
        const block = this.#replica.block(id);
        if (block !== undefined) known.set(id, block);
        else if (this.#replica.kindOf(id) === undefined) {
          const placeholder = foreignBlock(this.#replica, id);
          if (placeholder !== undefined) foreign.push(placeholder);
        }
        // The clock is read once for each few blocks: reading it costs about as much as one.
        if ((at & 15) === 0 && performance.now() >= deadline) break;
      }
    }
    if (this.#closed || this.#versionText() !== version) return null;
    return [...settleParents(known).values(), ...foreign];
  }

  /**
   * Every block of the board as the replica holds it now: read whole from the replica when its
   * version moved since the last read, else the blocks of that read. The blocks are shared
   * between snapshots and never changed in place. A block of a kind this build does not know
   * comes last, as the placeholder the page draws (#1570).
   */
  #blocks(): readonly Block[] {
    const version = JSON.stringify(boardVersion(this.#replica.document));
    if (this.#wholeBlocks?.version !== version) {
      const known = this.#replica.blocks().values();
      this.#wholeBlocks = { version, blocks: [...known, ...foreignBlocks(this.#replica)] };
    }
    return this.#wholeBlocks.blocks;
  }

  /**
   * Works out a block whose kind Solve works out (a note or a sticky) when its text changed,
   * as soon as `priority` says, and tells the page its results.
   */
  #work(block: Block, priority: SolvePriority): void {
    if (this.#solve.isOn?.() === false || blockDefinition(block.kind)?.solve !== true) return;
    if (block.foreign === true) return;
    if (this.#texts.get(block.id) === block.text) return;
    this.#texts.set(block.id, block.text);
    this.#waiting.add(block.id);
    this.#solve.work(block.id, block.text, priority).then((answer) => {
      if (answer === null) return;
      this.#waiting.delete(block.id);
      this.#results.set(block.id, answer);
      const results = { block: block.id, ...answer };
      this.#emit({ type: "board.results", board: this.board, results });
    }, (error) => {
      // A note Solve cannot work out shows no results; the board itself is unaffected. A Solve
      // worker that stopped is its pool's to log, and anything else is logged here.
      this.#waiting.delete(block.id);
      if (!isExpected(error, [ProtocolError])) logFailure(error);
    });
  }

  /**
   * How soon a note nobody is typing in is worked out: soon when it is open and on the person's
   * screen, after the rest otherwise, and always after the rest while it is collapsed.
   */
  #unedited(block: Block): SolvePriority {
    return untypedPriority(block, this.#area);
  }

  /**
   * Moves a note still waiting up to `visible` when it is open and now on the person's screen,
   * as `seen` does when the screen reaches it: a note that expanded while it waited comes up the
   * same way. A collapsed note, or one off the screen, stays where it is.
   */
  #moveUp(block: Block): void {
    if (this.#area === null || !this.#waiting.has(block.id)) return;
    if (waitingInArea([block.id], () => block, this.#area).length > 0) {
      this.#solve.prioritize(block.id, "visible");
    }
  }

  /**
   * Works out every note again, its text unchanged: the exchange rates Solve converts with
   * changed (ADR-0073). Each note's new results reach the page as they come, the notes on the
   * person's screen first.
   */
  recalculate(): void {
    this.#texts.clear();
    for (const block of this.#blocks()) this.#work(block, this.#unedited(block));
  }

  /**
   * Clears every result the page shows, as when Solve is turned off (#1564): each note worked out
   * is told it has no results, and nothing is kept, so turning Solve on works every note out
   * again. The notes' text is not touched.
   */
  clearResults(): void {
    for (const block of this.#results.keys()) {
      this.#emit({ type: "board.results", board: this.board, results: { block, lines: [] } });
    }
    this.#results.clear();
    this.#texts.clear();
    this.#waiting.clear();
  }

  /**
   * Whether the board holds block `id` and Solve works it out (a note or a sticky) while Solve
   * is on.
   */
  solves(id: string): boolean {
    if (this.#solve.isOn?.() === false) return false;
    const block = this.#replica.block(id);
    return block !== undefined && blockDefinition(block.kind)?.solve === true;
  }

  /**
   * The part of the board now on the person's screen (#152): the notes in it still waiting to be
   * worked out move ahead of the rest (ADR-0160), except the collapsed ones.
   */
  seen(area: ViewArea): void {
    this.#area = area;
    const blockOf = (id: string) => this.#replica.block(id);
    for (const id of waitingInArea(this.#waiting, blockOf, area)) {
      this.#solve.prioritize(id, "visible");
    }
  }

  /**
   * The comment messages (as `thread/message`) that no other device is known to hold: present
   * here and absent at every one of `versions`, the other devices' last seen versions. Empty
   * when `versions` is empty, and a version whose history cannot be read names nothing.
   */
  unsyncedMessages(versions: readonly Uint8Array[]): string[] {
    return unsyncedEverywhere(this.#replica, versions);
  }

  /**
   * The board's whole history as this view holds it, up to the last change the board sent,
   * as Loro bytes: a copy, for the history worker.
   */
  history(): Uint8Array {
    return this.#replica.document.exportSnapshot();
  }

  /**
   * Resolves once this view holds the change numbered `seq`, which the board sends after it
   * answers the write that made it; true when it arrived, false when `timeoutMs` passed first
   * (the board closed, or the client did).
   */
  caughtUp(seq: number, timeoutMs: number = CATCH_UP_TIMEOUT_MS): Promise<boolean> {
    return changeArrived(this.client, this.board, seq, timeoutMs);
  }

  /**
   * The whole board, for the page to start from: its blocks read a slice at a time, then the rest
   * of it in the same turn as the last slice, so the blocks and the sequence number agree.
   */
  async snapshot(): Promise<BoardSnapshot> {
    let blocks = await this.#readWhole();
    // A change that landed as the read finished is read now, in this turn, with the rest.
    if (this.#wholeBlocks?.version !== this.#versionText()) blocks = this.#blocks();
    return {
      board: this.board,
      seq: this.client.seq(this.board),
      blocks: [...blocks],
      connectors: [...this.#connectors.values()],
      locks: this.client.locks(this.board),
      presence: this.#others(this.client.presenceOf(this.board)),
      vote: this.client.voteOf(this.board),
      session: this.client.peer?.session ?? "",
      results: [...this.#results].map(([block, answer]) => ({ block, ...answer })),
      history: this.#history,
      startView: this.#replica.startView(),
      background: this.#replica.background(),
      tags: this.#replica.tags(),
      layers: this.#replica.layers(),
      comments: this.#replica.comments(),
      commentReads: this.#readPoints(),
    };
  }

  /**
   * The person's read points as a list; empty for an agent or before the first connection.
   */
  #readPoints(): CommentReadPoints {
    const peer = this.client.peer;
    if (peer === null || peer.kind !== "person") return [];
    const points = this.#replica.commentReads({
      kind: peer.kind,
      name: peer.name,
    });
    return [...points].map(([thread, message]) => ({ thread, message }));
  }

  /**
   * How many of the person's own changes to the board can be undone and redone, as the last write
   * left it; the content steps of its pointed blocks are counted apart (`personContent.ts`).
   */
  get historyDepth(): HistoryDepth {
    return this.#history;
  }

  /**
   * Keeps the undo and redo depth an answer to the person's write carries, when it has one.
   */
  wrote(reply: ServerMessage): void {
    if ((reply.type === "done" || reply.type === "refused") && reply.history !== undefined) {
      this.#history = reply.history;
    }
  }

  /**
   * Who is on the board apart from the person (#620): their own entries are never sent, so their
   * own cursor and avatar are never drawn, whichever session the page last heard of. That is
   * this view's session, read now, and every other session the core has held for the person
   * (`ownSession`), since a view opened again has a new one and an old one may linger.
   */
  #others(presence: readonly PresenceEntry[]): PresenceEntry[] {
    const own = this.client.peer?.session;
    return presence.filter((entry) => entry.session !== own && !this.#ownSession(entry.session));
  }

  /**
   * Whether a session is the person's own: this view's, read now, or one the core has held for
   * them before (#620); null before this view has a session, when no session can be told apart.
   */
  #ownTest(): ((session: string) => boolean) | null {
    const own = this.client.peer?.session;
    if (own === undefined) return null;
    return (session) => session === own || this.#ownSession(session);
  }

  /**
   * What the page should be told about one message from the server, or null.
   */
  #eventFor(message: ServerMessage): BoardEvent | null {
    if (message.type === "changes" && message.board === this.board) {
      return { type: "board.patch", patch: this.#patch(message.seq, message.commits) };
    }
    if (message.type === "locks" && message.board === this.board) {
      // The message carries only what changed; the client has applied it to the whole table.
      return { type: "board.locks", board: this.board, locks: this.client.locks(this.board) };
    }
    if (message.type === "votes" && message.board === this.board) {
      return { type: "board.votes", board: this.board, vote: message.vote };
    }
    if (message.type === "presence" && message.board === this.board) {
      return {
        type: "board.presence",
        board: this.board,
        presence: this.#others(message.presence),
      };
    }
    return null;
  }

  /**
   * Who wrote the batch, as the patch's fields (patchWriters.ts): who removed each block that went,
   * which blocks someone else changed (ADR-0166), and the undo and redo steps agents took (#1738).
   */
  #writersOf(
    blocks: readonly Block[],
    removed: readonly string[],
    commits: Parameters<typeof agentStepsOf>[0],
  ): Pick<BoardPatch, "removedBy" | "changedByOthers" | "changedByAgents" | "agentSteps"> {
    const presence = this.client.presenceOf(this.board);
    const own = this.client.peer?.session ?? null;
    const removedBy = removed.length === 0 ? [] : removersOf(removed, commits, presence, own);
    const others = changedByOthers(blocks.map((block) => block.id), commits, this.#ownTest());
    const steps = agentStepsOf(commits, presence, own);
    const agents = changedByAgentsOf(blocks.map((block) => block.id), commits, presence, own);
    return {
      removedBy,
      ...(others.length === 0 ? {} : { changedByOthers: others }),
      ...(agents.length === 0 ? {} : { changedByAgents: agents }),
      ...(steps.length === 0 ? {} : { agentSteps: steps }),
    };
  }

  /**
   * Whether a batch's patch is made in slices: it touches more than `SLICED_PATCH_BLOCKS` blocks,
   * or one is waiting, which every later patch follows so the page hears them in order.
   */
  #sliced(message: { readonly commits: readonly Commit[] }): boolean {
    if (this.#patching > 0) return true;
    let touched = 0;
    for (const commit of message.commits) touched += commit.blocks.length;
    return touched > SLICED_PATCH_BLOCKS;
  }

  /**
   * Makes a patch in slices after the ones before it, and tells the page when it is whole.
   */
  #patchLater(seq: number, commits: readonly Commit[], emit: (event: BoardEvent) => void): void {
    this.#patching += 1;
    this.#patched = this.#patched.then(async () => {
      try {
        const patch = await this.#patchSliced(seq, commits);
        if (patch !== null && !this.#closed) emit({ type: "board.patch", patch });
      } catch (error) {
        logFailure(error);
      } finally {
        this.#patching -= 1;
      }
    });
  }

  /**
   * The blocks the batch touched as they now are, and the connectors that changed.
   */
  #patch(seq: number, commits: readonly Commit[]): BoardPatch {
    const found: Found = { blocks: [], removed: [] };
    const touched = new Set(commits.flatMap((commit) => commit.blocks));
    for (const id of touched) this.#touch(id, found);
    return this.#finishPatch(seq, commits, touched, found);
  }

  /**
   * The same patch for a batch that touches many blocks, read a slice of `READ_SLICE_MS` at a time
   * with a turn of the thread between, so a bulk change (a paste of a thousand blocks) never holds
   * the core's thread (#1532). Null when the view closed meanwhile.
   */
  async #patchSliced(seq: number, commits: readonly Commit[]): Promise<BoardPatch | null> {
    const found: Found = { blocks: [], removed: [] };
    const touched = new Set(commits.flatMap((commit) => commit.blocks));
    const ids = [...touched];
    let at = 0;
    while (at < ids.length) {
      await nextTurn();
      if (this.#closed) return null;
      const deadline = performance.now() + READ_SLICE_MS;
      while (at < ids.length) {
        this.#touch(ids[at++] ?? "", found);
        if ((at & 7) === 0 && performance.now() >= deadline) break;
      }
    }
    return this.#finishPatch(seq, commits, touched, found);
  }

  /**
   * Reads one block a batch touched as it now is: added or changed, or removed.
   */
  #touch(id: string, found: Found): void {
    const block = this.#replica.block(id) ?? foreignBlock(this.#replica, id);
    if (block === undefined) {
      found.removed.push(id);
      this.#texts.delete(id);
      this.#results.delete(id);
      this.#waiting.delete(id);
      return;
    }
    found.blocks.push(block);
    // A text changed in a batch is one someone is typing or an agent is writing now, unless its
    // note is collapsed, which nobody is typing in.
    this.#work(block, changedPriority(block));
    // A note that expanded or moved onto the screen while it waited moves up (ADR-0160).
    this.#moveUp(block);
  }

  /**
   * The patch of a batch once its blocks are read: the connectors that changed and the rest of
   * the board's parts, each only when it changed.
   */
  #finishPatch(
    seq: number,
    commits: readonly Commit[],
    touched: ReadonlySet<string>,
    found: Found,
  ): BoardPatch {
    const { blocks, removed } = found;
    // Connectors carry no list of their own in a change, so the two sets are compared.
    const now = this.#replica.connectors();
    const connectors = [...now.values()].filter((connector) => {
      const before = this.#connectors.get(connector.id);
      return before === undefined || !sameConnector(before, connector);
    });
    const disconnected = [...this.#connectors.keys()].filter((id) => !now.has(id));
    this.#connectors = now;
    const patch = {
      board: this.board,
      seq,
      blocks,
      removed,
      ...this.#writersOf(blocks, removed, commits),
      connectors,
      disconnected,
    };
    const tagged = this.#tagsChanged(blocks, touched);
    // The start view is in no change's list either; it goes only when it changed.
    const startView = this.#replica.startView();
    const shown = JSON.stringify(startView);
    const withTags = {
      ...patch,
      ...this.#layersChanged(),
      ...this.#backgroundChanged(),
      ...this.#commentsChanged(touched.size > SLICED_PATCH_BLOCKS),
      ...(tagged === null ? {} : { tags: tagged }),
    };
    if (shown === this.#startView) return withTags;
    this.#startView = shown;
    return { ...withTags, startView };
  }

  /**
   * The board's background when the batch changed it (#222, ADR-0254), as a patch's field, null
   * when cleared; empty when it did not change.
   */
  #backgroundChanged(): { readonly background?: BoardBackgroundName | null } {
    const background = this.#replica.background();
    const shown = JSON.stringify(background);
    if (shown === this.#background) return {};
    this.#background = shown;
    return { background };
  }

  /**
   * The board's layers when the batch changed any (ADR-0134), as a patch's field; empty when none
   * changed.
   */
  #layersChanged(): { readonly layers?: readonly Layer[] } {
    const layers = this.#replica.layers();
    const shown = JSON.stringify(layers);
    if (shown === this.#layers) return {};
    this.#layers = shown;
    return { layers };
  }

  /**
   * The comment threads the batch added, changed or deleted (ADR-0192), as a patch's fields; empty
   * when it touched none. The replica's own diff says whether the batch touched the `comments`
   * root, so a keystroke in a note reads no thread; when the diff cannot be told, the threads are
   * compared whole.
   */
  #commentsChanged(
    bulk: boolean,
  ): Pick<BoardPatch, "comments" | "commentsRemoved" | "commentReads"> {
    const since = this.#commentVersion;
    this.#commentVersion = boardVersion(this.#replica.document);
    // A bulk batch is not diffed: Loro's diff of a thousand blocks takes 70 ms in one step, and
    // the threads, which a bulk batch rarely touches, are compared whole instead (#1532).
    const changes = bulk ? null : boardChangesSince(this.#replica.document, since);
    const reads = changes === null || changes.roots.has("commentReads") ? this.#readsChanged() : {};
    if (changes !== null && !changes.roots.has("comments")) return reads;
    const threads = this.#replica.comments();
    const now = threadTexts(threads);
    const changed = threads.filter((thread) =>
      now.get(thread.id) !== this.#comments.get(thread.id)
    );
    const removed = [...this.#comments.keys()].filter((id) => !now.has(id));
    this.#comments = now;
    return {
      ...reads,
      ...(changed.length === 0 ? {} : { comments: changed }),
      ...(removed.length === 0 ? {} : { commentsRemoved: removed }),
    };
  }

  /**
   * The person's read points, whole, when they differ from those the page was last told (#209).
   */
  #readsChanged(): Pick<BoardPatch, "commentReads"> {
    const commentReads = this.#readPoints();
    const shown = JSON.stringify(commentReads);
    if (shown === this.#reads) return {};
    this.#reads = shown;
    return { commentReads };
  }

  /**
   * The board's tags when the batch changed any (ADR-0123), or null. The blocks carrying a changed
   * tag are added to `blocks`, read again, since what they show changed with it although no
   * change named them.
   */
  #tagsChanged(blocks: Block[], touched: ReadonlySet<string>): readonly Tag[] | null {
    const tags = this.#replica.tags();
    const now = tagTexts(tags);
    const changed = new Set(
      [...now.keys(), ...this.#tags.keys()].filter((id) => now.get(id) !== this.#tags.get(id)),
    );
    if (changed.size === 0) return null;
    this.#tags = now;
    for (const id of this.#replica.blocksCarrying(changed)) {
      if (touched.has(id)) continue;
      const block = this.#replica.block(id);
      if (block !== undefined) blocks.push(block);
    }
    return tags;
  }

  /**
   * Stops listening; the client itself is closed by its owner.
   */
  close(): void {
    this.#closed = true;
    this.#stop();
    // The replica is freed a board to a task (#1533): its client closes with the view, and nothing
    // reads a closed view's board again.
    freeInTurn(this.#replica);
  }
}

/**
 * Each tag as JSON text by id, to tell which changed.
 */
function tagTexts(tags: readonly Tag[]): ReadonlyMap<string, string> {
  return new Map(tags.map((tag) => [tag.id, JSON.stringify(tag)]));
}

/**
 * Each comment thread as JSON text by id, to tell which changed.
 */
function threadTexts(threads: readonly CommentThread[]): ReadonlyMap<string, string> {
  return new Map(threads.map((thread) => [thread.id, JSON.stringify(thread)]));
}
