/**
 * @module
 * The history worker's sessions, apart from the worker itself so tests can drive them. Each
 * request is read through `parseReplayRequest` and answered once: with its reply, with an
 * error reply naming what was wrong, or (for a seek a newer seek replaced) with
 * `replay.superseded`.
 *
 * Opening a session reads the board's history a slice of changes at a time and gives the
 * event loop back between slices, so the worker keeps answering pings and other sessions
 * while a long history is read. A thinned board's replay first reads what came before its cut
 * (replayStart.ts). Seeks wait one turn of the event loop before they are worked
 * out, so a burst of them (a playhead dragged fast, a thousand a second) costs one frame for
 * the latest and an instant `replay.superseded` for each it replaced.
 *
 * ```mermaid
 * flowchart LR
 *   OPEN["replay.open"] -->|"200 changes a slice"| BUILD["Reading"]
 *   BUILD --> READY["Ready"]
 *   SEEK["replay.seek"] --> SLOT["One waiting seek<br/>per session"]
 *   SLOT -->|"next turn"| FRAME["replay.frame"]
 *   SLOT -->|"replaced"| SUPERSEDED["replay.superseded"]
 * ```
 */
import {
  BoardHistoryReader,
  CrdtDocument,
  CrdtError,
  readSchema,
  SchemaError,
} from "@notorious/model";
import {
  type ErrorReply,
  errorReply,
  MAX_DISCARD_CALLS,
  MAX_REPLAY_SESSIONS,
  parseReplayRequest,
  type Playhead,
  type ReplayChangedRequest,
  type ReplayDiscardRequest,
  type ReplayOpenRequest,
  type ReplayReply,
  type ReplayRequest,
  type ReplayRestoreRequest,
  type ReplayUndoAuthorRequest,
} from "@notorious/protocol";
import { changedSince } from "./changedSince.ts";
import { ReplayIndex } from "./replayIndex.ts";
import { changesBeforeStart, isThinned } from "./replayStart.ts";
import { ReplaySession } from "./replaySession.ts";
import { planRestore } from "./boardRestore.ts";
import { planAuthorUndo } from "./boardAuthorUndo.ts";
import { planDiscard } from "./threadDiscard.ts";
import type { DiscardPlan } from "./discardPlan.ts";

/**
 * How many changes are read before the event loop is given back while a session opens.
 */
export const BUILD_SLICE = 200;

/**
 * How many boards' read histories the worker keeps after their sessions close, so opening one
 * again reads only the changes made since (ADR-0143).
 */
export const KEPT_HISTORIES = 2;

/**
 * The blocks whose picture `plan` leaves out, as an answer sends them.
 */
function leftOut(plan: Pick<DiscardPlan, "picturesLeftOut">): { count: number; blocks: string[] } {
  return { count: plan.picturesLeftOut.count, blocks: [...plan.picturesLeftOut.blocks] };
}

/**
 * Runs `work` on a later turn of the event loop.
 */
export type Later = (work: () => void) => void;

/**
 * The next turn of the event loop, through a message to itself. `setTimeout(work, 0)` waits
 * about 10 ms on Windows, which alone would spend most of a frame's time on every seek.
 */
export function messageTurn(): Later {
  const channel = new MessageChannel();
  const waiting: (() => void)[] = [];
  channel.port1.onmessage = () => waiting.shift()?.();
  return (work) => {
    waiting.push(work);
    channel.port2.postMessage(null);
  };
}

/**
 * A session being read or ready, with the seek waiting to be worked out.
 */
interface Entry {
  readonly board: string;
  session: ReplaySession | null;
  /**
   * The reader of a ready session's whole history, kept so the history can be taken up again
   * when the session closes; null for a thinned board, whose reader is freed once read.
   */
  reader: BoardHistoryReader | null;
  waiting: { readonly id: number; readonly at: Playhead; readonly full: boolean } | null;
  closed: boolean;
}

/**
 * A board's history as a closed session left it: its reader, at the end of what it read, and
 * the index of what it read.
 */
interface KeptHistory {
  readonly reader: BoardHistoryReader;
  readonly index: ReplayIndex;
}

/**
 * The history worker's sessions.
 */
export class ReplayHost {
  readonly #sessions = new Map<string, Entry>();
  /**
   * Read histories by board, the least recently kept first, at most KEPT_HISTORIES of them.
   */
  readonly #kept = new Map<string, KeptHistory>();
  readonly #post: (reply: ReplayReply | ErrorReply) => void;
  readonly #later: Later;

  constructor(post: (reply: ReplayReply | ErrorReply) => void, later: Later = messageTurn()) {
    this.#post = post;
    this.#later = later;
  }

  /**
   * The boards whose read history is kept for the next session, the least recently kept first.
   */
  get keptBoards(): string[] {
    return [...this.#kept.keys()];
  }

  /**
   * How many sessions are open or opening.
   */
  get size(): number {
    return this.#sessions.size;
  }

  /**
   * Takes one untrusted request.
   */
  receive(data: unknown, requestId: number | null): void {
    const parsed = parseReplayRequest(data);
    if (!parsed.ok) {
      this.#post(errorReply(requestId, parsed.problem.code, parsed.problem.message));
      return;
    }
    this.#handle(parsed.value);
  }

  #handle(request: ReplayRequest): void {
    // Open and close need no ready session, and a list of changes has none; every other request
    // does, and a seek waits its turn.
    if (request.type === "replay.open") {
      this.#open(request);
      return;
    }
    if (request.type === "replay.changed") {
      this.#changed(request);
      return;
    }
    const entry = this.#sessions.get(request.session);
    if (request.type === "replay.close") {
      if (entry !== undefined) this.#close(request.session, entry);
      this.#post({ type: "replay.closed", id: request.id, session: request.session });
      return;
    }
    const session = entry?.session ?? null;
    if (entry === undefined || session === null) {
      const state = entry === undefined ? "is not open" : "is still opening";
      this.#refuse(request.id, `replay session ${request.session} ${state}`);
      return;
    }
    if (request.type === "replay.seek") {
      this.#queueSeek(request.session, entry, request.id, request.at, request.full === true);
      return;
    }
    if (request.type === "replay.timeline") {
      this.#post({
        type: "replay.timeline",
        id: request.id,
        session: request.session,
        total: session.index.length,
        entries: session.index.entries(
          request.from,
          request.limit,
          request.author,
          request.thread,
        ),
      });
      return;
    }
    if (request.type === "replay.discard") {
      this.#discard(request, session.index);
      return;
    }
    if (request.type === "replay.undoAuthor") {
      this.#undoAuthor(request, session.index);
      return;
    }
    if (request.type === "replay.restore") {
      this.#restore(request, session.index);
      return;
    }
    const compared = session.compare(request.from, request.to);
    this.#post({ type: "replay.compared", id: request.id, session: request.session, ...compared });
  }

  /**
   * Answers how to take a thread's work back off the session's board, or refuses a plan too
   * long to send. The plan's two runs count together against the limit.
   */
  #discard(request: ReplayDiscardRequest, index: ReplayIndex): void {
    const gone = new Set(request.gonePictures);
    const { connectorsRestored: _connectors, ...plan } = planDiscard(
      index,
      request.thread,
      request.self ?? null,
      gone,
    );
    if (plan.calls.length + plan.afterwards.length > MAX_DISCARD_CALLS) {
      this.#refuse(request.id, "that thread changed too much to take back at once");
      return;
    }
    // The lists are copied, since a plan's are read-only and a message's are not.
    this.#post({
      type: "replay.discarded",
      id: request.id,
      session: request.session,
      ...plan,
      calls: [...plan.calls],
      afterwards: [...plan.afterwards],
      tagsLeftOut: [...plan.tagsLeftOut],
      layersLeftOut: [...plan.layersLeftOut],
      pictures: [...plan.pictures],
      picturesLeftOut: leftOut(plan),
      reactionsLeftOut: plan.reactionsLeftOut,
    });
  }

  /**
   * Answers how to put the session's board back as it was at a point, or refuses a plan too long
   * to send (ADR-0244).
   */
  #restore(request: ReplayRestoreRequest, index: ReplayIndex): void {
    const gone = new Set(request.gonePictures);
    const plan = planRestore(index, request.at, request.self ?? null, gone);
    if (plan.calls.length + plan.afterwards.length > MAX_DISCARD_CALLS) {
      this.#refuse(request.id, "that restore changes too much to run at once");
      return;
    }
    this.#post({
      type: "replay.restored",
      id: request.id,
      session: request.session,
      ...plan,
      calls: [...plan.calls],
      afterwards: [...plan.afterwards],
      tagsLeftOut: [...plan.tagsLeftOut],
      layersLeftOut: [...plan.layersLeftOut],
      pictures: [...plan.pictures],
      picturesLeftOut: leftOut(plan),
    });
  }

  /**
   * Answers how to take one author's changes since a time back off the session's board, or refuses
   * a plan too long to send (ADR-0245).
   */
  #undoAuthor(request: ReplayUndoAuthorRequest, index: ReplayIndex): void {
    const plan = planAuthorUndo(
      index,
      request.author,
      request.since,
      request.self ?? null,
      request.thread ?? null,
      new Set(request.gonePictures),
    );
    if (plan.calls.length + plan.afterwards.length > MAX_DISCARD_CALLS) {
      this.#refuse(request.id, "that author changed too much to take back at once");
      return;
    }
    // The lists are copied, since a plan's are read-only and a message's are not.
    this.#post({
      type: "replay.authorUndone",
      id: request.id,
      session: request.session,
      ...plan,
      calls: [...plan.calls],
      afterwards: [...plan.afterwards],
      tagsLeftOut: [...plan.tagsLeftOut],
      layersLeftOut: [...plan.layersLeftOut],
      pictures: [...plan.pictures],
      picturesLeftOut: leftOut(plan),
      groups: [...plan.groups],
    });
  }

  /**
   * Answers what others changed on a board since a point (ADR-0712). The copy it is sent is read
   * once and freed: no session is opened, and nothing is kept for the next one.
   */
  #changed(request: ReplayChangedRequest): void {
    const document = CrdtDocument.create();
    try {
      document.import(request.state);
      readSchema(document);
      this.#post({
        type: "replay.changed",
        id: request.id,
        answer: changedSince(document, request),
      });
    } catch (error) {
      if (!(error instanceof CrdtError) && !(error instanceof SchemaError)) throw error;
      this.#refuse(request.id, `the board's history could not be read: ${error.message}`);
    } finally {
      document.free();
    }
  }

  #refuse(id: number, message: string): void {
    this.#post(errorReply(id, "invalid_message", message));
  }

  #open(request: ReplayOpenRequest): void {
    if (this.#sessions.has(request.session)) {
      this.#refuse(request.id, `replay session ${request.session} is already open`);
      return;
    }
    if (this.#sessions.size >= MAX_REPLAY_SESSIONS) {
      this.#refuse(request.id, `a history worker holds at most ${MAX_REPLAY_SESSIONS} sessions`);
      return;
    }
    let taken: KeptHistory | null;
    let reader: BoardHistoryReader;
    try {
      taken = this.#takeUp(request);
      reader = taken?.reader ?? BoardHistoryReader.open(request.state);
    } catch (error) {
      if (!(error instanceof CrdtError) && !(error instanceof SchemaError)) throw error;
      this.#refuse(request.id, `the board's history could not be read: ${error.message}`);
      return;
    }
    const entry: Entry = {
      board: request.board,
      session: null,
      reader: null,
      waiting: null,
      closed: false,
    };
    this.#sessions.set(request.session, entry);
    // A history kept from an earlier session goes on from where that one stopped reading.
    if (taken !== null) {
      this.#build(request, entry, taken.reader, taken.index);
      return;
    }
    // A board that keeps its whole history starts reading at once; only a thinned one waits
    // for its archive to be checked.
    if (!isThinned(reader)) {
      this.#build(request, entry, reader, new ReplayIndex());
      return;
    }
    void this.#start(request, entry, reader);
  }

  /**
   * Reads what came before a thinned board's cut into a new index, then the board's own
   * changes. An archive that cannot be read is not a refusal: the replay starts at the cut.
   */
  async #start(
    request: ReplayOpenRequest,
    entry: Entry,
    reader: BoardHistoryReader,
  ): Promise<void> {
    const index = new ReplayIndex();
    try {
      for (const change of await changesBeforeStart(reader, request.archive ?? [])) {
        index.add(change);
      }
    } catch (error) {
      reader.free();
      // A session closed meanwhile, and one opened again under its name, are left alone.
      if (this.#sessions.get(request.session) === entry) this.#sessions.delete(request.session);
      const reason = error instanceof Error ? error.message : "an unknown failure";
      this.#refuse(request.id, `the board's history could not be read: ${reason}`);
      return;
    }
    this.#build(request, entry, reader, index);
  }

  /**
   * Reads one slice of the history, then either finishes or asks for another turn.
   */
  #build(
    request: ReplayOpenRequest,
    entry: Entry,
    reader: BoardHistoryReader,
    index: ReplayIndex,
  ): void {
    // A session closed while it opened stops here and frees what it read.
    if (entry.closed) {
      reader.free();
      this.#refuse(request.id, `replay session ${request.session} was closed while it opened`);
      return;
    }
    try {
      for (const change of reader.read(BUILD_SLICE)) index.add(change);
    } catch (error) {
      reader.free();
      this.#sessions.delete(request.session);
      const reason = error instanceof Error ? error.message : "an unknown failure";
      this.#refuse(request.id, `the board's history could not be read: ${reason}`);
      return;
    }
    if (!reader.done) {
      this.#later(() => this.#build(request, entry, reader, index));
      return;
    }
    // A whole history's reader is kept with its session, to be taken up again after it closes.
    if (isThinned(reader)) reader.free();
    else entry.reader = reader;
    entry.session = new ReplaySession(request.board, index);
    this.#post({
      type: "replay.opened",
      id: request.id,
      session: request.session,
      board: request.board,
      changes: index.length,
    });
  }

  #queueSeek(name: string, entry: Entry, id: number, at: Playhead, full: boolean): void {
    const replaced = entry.waiting;
    // A whole frame asked for stays asked for when a newer seek replaces it, so the client that
    // asked for one still gets the whole board.
    entry.waiting = { id, at, full: full || replaced?.full === true };
    if (replaced !== null) {
      this.#post({ type: "replay.superseded", id: replaced.id, session: name });
      return;
    }
    this.#later(() => {
      const waiting = entry.waiting;
      entry.waiting = null;
      if (waiting === null || entry.closed || entry.session === null) return;
      this.#post({
        type: "replay.frame",
        id: waiting.id,
        session: name,
        ...entry.session.seek(waiting.at, waiting.full),
      });
    });
  }

  #close(name: string, entry: Entry): void {
    entry.closed = true;
    if (entry.session !== null && entry.reader !== null) {
      this.#keep(entry.board, { reader: entry.reader, index: entry.session.index });
      entry.reader = null;
    }
    if (entry.waiting !== null) {
      this.#post({ type: "replay.superseded", id: entry.waiting.id, session: name });
      entry.waiting = null;
    }
    this.#sessions.delete(name);
  }

  /**
   * Keeps `history` as `board`'s, in place of any kept before, letting the least recently kept
   * go past KEPT_HISTORIES.
   */
  #keep(board: string, history: KeptHistory): void {
    this.#kept.get(board)?.reader.free();
    this.#kept.delete(board);
    this.#kept.set(board, history);
    for (const [oldest, kept] of this.#kept) {
      if (this.#kept.size <= KEPT_HISTORIES) break;
      kept.reader.free();
      this.#kept.delete(oldest);
    }
  }

  /**
   * The history kept for the board `request` opens, taken out and brought up to `request`'s
   * state, or null when none is kept or the history did not only grow since (a change synced in
   * before ones already read), which is then read afresh. A state that is not a board's history
   * throws, as opening it would.
   */
  #takeUp(request: ReplayOpenRequest): KeptHistory | null {
    const kept = this.#kept.get(request.board);
    if (kept === undefined) return null;
    this.#kept.delete(request.board);
    let grew = false;
    try {
      grew = kept.reader.position === kept.index.length && kept.reader.extend(request.state);
    } finally {
      if (!grew) kept.reader.free();
    }
    return grew ? kept : null;
  }
}
