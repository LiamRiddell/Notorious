/**
 * @module
 *
 * The board actor: one board's single writer, its locks, edits, reads, presence, selection and flushing.
 */
import {
  boardSelectionSource,
  CommandError,
  InputError,
  inputRefusalCode,
  type SelectionPlan,
} from "@notorious/commands";
import type { Board } from "@notorious/model";
import {
  type ActivityChange,
  batchOf,
  type Bring,
  type ConnectionEvent,
  DEFAULT_LAYER_NAME,
  type EditLeasePhase,
  type Floating,
  type LockKind,
  MAX_ACTIVITY_BLOCKS,
  MAX_CONNECTION_EVENTS,
  MAX_LOCK_BLOCKS,
  type PresenceEntry,
  type PresenceTimer,
  refusal,
  type RelationshipQuery,
  type ServerMessage,
  type WriterView,
} from "@notorious/protocol";
import { readViews } from "./readViews.ts";
import { applyBring } from "./bringPlans.ts";
import { onlyChanged } from "./changeCounts.ts";
import { changeMessages } from "./changeParts.ts";
import { gateFloating } from "./floatingGate.ts";
import { REFUSED_VOTE, stepOf, writeCommitMessage } from "./commitMessage.ts";
import { storedLockReason } from "./editLease.ts";
import { AGENT_IDLE_MS, LockTable } from "./locks.ts";
import { connectorKey } from "./blockWriters.ts";
import { commitOf, OWN_SESSION } from "./commits.ts";
import { blocksTouchedBy, isTyping, takeInUpdate, type Touched } from "./lackedChanges.ts";
import { runVote } from "./voteActions.ts";
import {
  type Member,
  READ_AHEAD_MIN_BLOCKS,
  READ_AHEAD_PAUSE_MS,
  READ_AHEAD_SLICE_MS,
} from "./actorTypes.ts";
import { BoardActorChanges } from "./actorChanges.ts";

/**
 * One open board and the writers subscribed to it.
 */
export class BoardActor extends BoardActorChanges {
  /**
   * Locks blocks for a writer, all or none.
   */
  lock(session: string, id: number, blocks: readonly string[], kind: LockKind): void {
    const member = this.member(session);
    if (member === undefined) return;
    this.active(member);
    const missing = blocks.find((block) => !this.board.hasBlock(block));
    if (missing !== undefined) {
      member.client.send(refusal(id, "missing", `no block ${missing}`));
      return;
    }
    const refused = this.internalLocks.acquire(member.client.peer, blocks, kind, this.clock.now());
    if (refused !== null) {
      member.client.send(refusal(id, refused.code, refused.message, refused.locks));
      return;
    }
    member.client.send({ type: "done", id, seq: null });
    this.scheduleFlush();
  }

  /**
   * Begins, renews or ends a writer's editing lock on one block (ADR-0187). Each is a command
   * from the writer's budget, so an editor renewing every two seconds costs almost nothing and a
   * client hammering it is slowed like any other writer.
   */
  edit(session: string, id: number, block: string, phase: EditLeasePhase): void {
    const member = this.writer(session, id);
    if (member === undefined) return;
    const now = this.clock.now();
    // Ending is always done: ending an edit that is not held is nothing to refuse.
    if (phase === "end") {
      this.internalLocks.endEditing(session, block);
      member.client.send({ type: "done", id, seq: null });
      this.scheduleFlush();
      return;
    }
    // Beginning is refused at the door: no such block, a lock stored on the board, then another
    // writer's lock, so an editor learns why before the person types.
    if (!this.board.hasBlock(block)) {
      member.client.send(refusal(id, "missing", `no block ${block}`));
      return;
    }
    const stored = storedLockReason(this.board, block);
    if (stored !== null) {
      member.client.send(refusal(id, "locked_block", stored));
      return;
    }
    const refused = this.internalLocks.beginEditing(member.client.peer, block, now);
    if (refused !== null) {
      member.client.send(refusal(id, refused.code, refused.message, refused.locks));
      return;
    }
    member.client.send({ type: "done", id, seq: null });
    this.scheduleFlush();
  }

  /**
   * Releases a writer's locks on blocks.
   */
  unlock(session: string, id: number, blocks: readonly string[]): void {
    const member = this.member(session);
    if (member === undefined) return;
    this.active(member);
    this.internalLocks.release(session, blocks);
    member.client.send({ type: "done", id, seq: null });
    this.scheduleFlush();
  }

  /**
   * A person breaks agents' locks.
   */
  breakLocks(session: string, id: number, blocks: readonly string[]): void {
    const member = this.member(session);
    if (member === undefined) return;
    this.active(member);
    const refused = this.internalLocks.breakLocks(member.client.peer, blocks, this.clock.now());
    if (refused !== null) {
      member.client.send(refusal(id, refused.code, refused.message, refused.locks));
      return;
    }
    member.client.send({ type: "done", id, seq: null });
    this.scheduleFlush();
  }

  /**
   * Reads blocks from the committed state: every block, or the ones named, and with `contents`
   * everything their frames hold and the connectors among them all, as a copy takes them. With
   * `comments` the answer also carries the board's comment threads (ADR-0192), and with
   * `relationships` the Mermaid text of the part of the board it names (ADR-0320), from the
   * board's relationship index. With `transaction`, it reads that run transaction's working copy
   * instead, so a run reads its own writes (ADR-0413).
   */
  read(
    session: string,
    id: number,
    blocks: readonly string[] | null,
    contents = false,
    comments = false,
    relationships?: RelationshipQuery,
    transaction: string | null = null,
  ): void {
    const member = this.member(session);
    if (member === undefined) return;
    this.active(member);
    const open = transaction === null ? null : this.transactionOf(member, id, transaction);
    if (transaction !== null && open === null) return;
    const board = open?.readable(this.board) ?? this.board;
    const { views, connectors } = readViews(board, blocks, contents);
    // The board's tags go with the blocks, so the ids they carry read as names (ADR-0123).
    const tags = board.tags();
    // So are the layers, when the board has more than the Default it was made with (ADR-0134).
    const layers = board.layers();
    const layered = layers.length > 1 || layers.some((layer) => layer.name !== DEFAULT_LAYER_NAME);
    const threads = comments ? board.comments() : [];
    const section = relationships === undefined
      ? undefined
      : open?.relationships(this.id, relationships) ?? this.relationships.read(relationships);
    member.client.send({
      type: "blocks",
      id,
      board: this.id,
      seq: this.internalSeq,
      blocks: views,
      connectors,
      ...(tags.length === 0 ? {} : { tags }),
      ...(layered ? { layers } : {}),
      // The comment threads, when the reader asked for them and the board has any (ADR-0192).
      ...(comments && threads.length > 0 ? { comments: threads } : {}),
      ...(section === undefined ? {} : { relationships: section }),
    });
  }

  /**
   * Keeps a writer's leases alive while it works without editing.
   */
  renew(session: string): void {
    const member = this.member(session);
    if (member !== undefined) this.active(member);
  }

  /**
   * Where a writer points, what it has selected, for a writer with a screen the part of the
   * board on it (#152), and how many times it has asked everyone to come to it (#151). Live
   * only, never saved.
   */
  presence(
    session: string,
    cursor: PresenceEntry["cursor"],
    selection: readonly string[],
    view?: WriterView,
    summon?: number,
    bring?: Bring,
    follows?: string,
    chat?: string,
    floating?: Floating,
    timer?: PresenceTimer,
  ): void {
    const member = this.member(session);
    if (member === undefined) return;
    const gated = gateFloating(
      member.client.peer.kind,
      member.presence.floating,
      floating,
      member.floatedAt,
      this.clock.now(),
    );
    member.floatedAt = gated.floatedAt;
    member.presence = {
      ...member.client.peer,
      cursor,
      selection,
      ...(view === undefined ? {} : { view }),
      ...(summon === undefined ? {} : { summon }),
      // An agent's bring is set only by its summon command, which the actor checks and limits.
      ...(bring === undefined || member.client.peer.kind === "agent" ? {} : { bring }),
      ...(follows === undefined ? {} : { follows }),
      ...(chat === undefined ? {} : { chat }),
      ...(gated.floating === undefined ? {} : { floating: gated.floating }),
      ...(timer === undefined ? {} : { timer }),
    };
    this.presenceChanged = true;
    this.scheduleFlush();
  }

  /**
   * Runs a selection command on a writer's own selection (ADR-0101): planned against the
   * committed state and the writer's presence, the new selection goes out as that presence and
   * is answered with the ids left out. A selection larger than presence carries is refused
   * `too_large`, leaving the selection as it was.
   */
  select(session: string, id: number, name: string, raw: unknown): void {
    const member = this.member(session);
    if (member === undefined) return;
    this.active(member);
    const plan = this.planSelection(member, id, name, raw);
    if (plan === null) return;
    // Presence carries at most MAX_LOCK_BLOCKS ids, so a larger selection is refused whole.
    if (plan.selection.length > MAX_LOCK_BLOCKS) {
      member.client.send(refusal(
        id,
        "too_large",
        `the selection would hold ${plan.selection.length} items, more than ${MAX_LOCK_BLOCKS}`,
      ));
      return;
    }
    // Everyone who may be brought: the people on this board, never agents or other boards.
    const people = [...this.members.values()]
      .filter((other) => other.client.peer.kind === "person")
      .map((other) => other.client.peer.session);
    const bringing = applyBring(member, id, plan, people, this.clock.now());
    if (bringing === null) return;
    const voting = this.applyVote(member, id, plan);
    if (voting === null) return;
    // Only this writer's own presence changes; everyone hears of it with the next batch.
    member.presence = { ...member.presence, selection: [...plan.selection], ...bringing.presence };
    this.presenceChanged = true;
    this.scheduleFlush();
    member.client.send({
      type: "selected",
      id,
      board: this.id,
      selection: plan.selection,
      dropped: plan.dropped,
      note: joinNotes(plan.note ?? voting ?? null, bringing.note),
    });
  }

  /**
   * Carries out what a plan asks of the board's vote (#1010, ADR-0243): the vote's rules answer, a
   * counted result is written to the blocks as one change, and every writer is told how the vote
   * now stands. Answers the note for the writer (null for a plan that asks nothing of the vote),
   * or null with the refusal sent.
   */
  protected applyVote(member: Member, id: number, plan: SelectionPlan): string | null | undefined {
    if (plan.vote === undefined) return undefined;
    const { client } = member;
    const present = this.members.has(this.votes.facilitator?.session ?? "");
    const outcome = runVote(this.board, this.votes, {
      ...client.peer,
      facilitatorPresent: present,
    }, plan.vote);
    if (!outcome.ok) {
      member.client.send(refusal(id, outcome.code, outcome.message));
      return null;
    }
    if (outcome.write !== null) this.writeVotes(member, id, outcome.write, outcome.note);
    this.sendVotes();
    return outcome.note;
  }

  /**
   * Writes block vote counts as one change in the writer's name, the way an edit is written: the
   * board commits with a message that names the writer and the note, and every client hears of it
   * in the next batch (#1010, ADR-0243). A count the board refuses reverts the whole change.
   */
  protected writeVotes(
    member: Member,
    id: number,
    counts: ReadonlyMap<string, number | null>,
    note: string,
  ): void {
    const { client } = member;
    const author = { kind: client.peer.kind, name: client.peer.name };
    const thread = client.thread ?? null;
    const step = stepOf(this.openStep, client.peer.session, null, this.internalSeq + 1);
    // The mark is where the board goes back to when one count is refused.
    const mark = this.board.document.mark();
    try {
      for (const [block, count] of counts) this.board.setVotes(block, count);
    } catch (error) {
      this.board.revertTo(mark, REFUSED_VOTE);
      throw error;
    }
    this.board.commit(writeCommitMessage(author, note, thread, step.step));
    this.openStep = step.open;
    this.internalSeq++;
    this.textLog.append(this.internalSeq, [], client.peer.session, null);
    const changed = [...counts.keys()];
    this.commits.push(commitOf(client.peer.session, id, this.internalSeq, changed, note, []));
    this.record({
      author,
      thread,
      note,
      blocks: changed,
      counts: onlyChanged(changed.length),
      at: this.clock.now(),
    });
    this.persistNow();
    this.scheduleFlush();
  }

  /**
   * Tells writers how the vote stands, each its own view (#1010): everyone on the board, or only
   * `session`. A vote that is not open reads as null, which tells a writer it has ended.
   */
  protected override sendVotes(session?: string): void {
    for (const member of this.members.values()) {
      if (session !== undefined && member.client.peer.session !== session) continue;
      const view = this.votes.view(member.client.peer.session, this.members.size);
      // A writer never told of a vote is not told that none is open.
      if (view === null && !this.voteShown.has(member.client.peer.session)) continue;
      if (view === null) this.voteShown.delete(member.client.peer.session);
      else this.voteShown.add(member.client.peer.session);
      member.client.send({ type: "votes", board: this.id, vote: view });
    }
  }

  /**
   * Plans a selection command for a writer against the committed board and its presence, or
   * sends the refusal and answers null: a name that is not a selection command, an input its
   * schema refuses, or a plan the command refuses.
   */
  protected planSelection(
    member: Member,
    id: number,
    name: string,
    raw: unknown,
  ): SelectionPlan | null {
    // A name that is no selection command is refused as an edit's would be.
    const command = this.registry.selection(name);
    if (command === undefined) {
      const known = this.registry.get(name) !== undefined;
      member.client.send(refusal(
        id,
        known ? "invalid" : "missing",
        known ? `${name} is not a selection command` : `no command named ${name}`,
      ));
      return null;
    }
    try {
      // Planned against the committed board and this writer's own selection, never another's.
      const input = command.input.read(raw, "input");
      return command.select(input, boardSelectionSource(this.board), member.presence.selection);
    } catch (error) {
      if (error instanceof InputError) {
        member.client.send(refusal(id, inputRefusalCode(error.path), error.message));
        return null;
      }
      if (error instanceof CommandError) {
        member.client.send(refusal(id, error.reason, error.message));
        return null;
      }
      throw error;
    }
  }

  /**
   * Housekeeping, about once a second: ends locks past their expiry, and renews the leases of
   * agents still working (a request within the last five minutes), as the MCP gateway would.
   */
  tick(): void {
    const now = this.clock.now();
    for (const member of this.members.values()) {
      const { peer } = member.client;
      // A clock set back since the agent's last request counts from now, so its leases still stop
      // being renewed five minutes after the agent went quiet and not an hour later (#3934).
      if (member.lastActivity > now) member.lastActivity = now;
      if (peer.kind === "agent" && now - member.lastActivity < AGENT_IDLE_MS) {
        this.internalLocks.renew(peer.session, now);
      }
    }
    if (this.internalLocks.expire(now)) this.scheduleFlush();
    this.takeInLacked();
    // A run whose gateway stopped without ending it lets go of its working copy (ADR-0413).
    this.transactions.sweep(now);
    // A change the board could not follow (a large import) has it read its handles again; a board
    // that holds all of them answers the slice at once.
    this.scheduleReadAhead();
  }

  /**
   * Has the board read its blocks in idle time, a slice at a time, so the first command over many
   * cards finds them read (#1520, ADR-0348). Nothing for a small board. A board that has read all
   * its blocks and has seen no change it could not follow answers a slice at once.
   */
  protected override scheduleReadAhead(): void {
    if (this.closed || this.cancelReadAhead !== null) return;
    if (this.board.blockCount < READ_AHEAD_MIN_BLOCKS) return;
    this.cancelReadAhead = this.clock.schedule(() => {
      this.cancelReadAhead = null;
      if (this.board.readAhead(READ_AHEAD_SLICE_MS)) this.scheduleReadAhead();
    }, READ_AHEAD_PAUSE_MS);
  }

  protected override internalPresence(): PresenceEntry[] {
    return [...this.members.values()].map((member) => member.presence);
  }

  /**
   * Batches go out at most once per frame: the first change after a quiet spell goes on the
   * next turn of the event loop, and changes that follow it wait for the rest of the frame.
   */
  protected override scheduleFlush(): void {
    if (this.cancelFlush !== null) return;
    // The wait is never longer than a frame: a clock set back since the last flush would otherwise
    // hold every client's view of the board for as long as the step (#3934).
    const wait = Math.min(
      this.batchMs,
      Math.max(0, this.lastFlush + this.batchMs - this.clock.now()),
    );
    this.cancelFlush = this.clock.schedule(() => {
      this.cancelFlush = null;
      this.flush();
    }, wait);
  }

  /**
   * Hands the changes since the last hand-off to the vault, if any.
   */
  protected override persistNow(): void {
    if (this.persist === undefined) return;
    const update = this.board.document.exportSince(this.persisted);
    this.persisted = this.board.document.version();
    const kept = this.persist(update);
    if (kept === undefined) return;
    this.unkept = kept;
    void kept.then(() => {
      if (this.unkept === kept) this.unkept = null;
    });
  }

  /**
   * Keeps connector events for the next batch, when the actor reports them: at most one batch's
   * worth, the rest only counted, so a change to 10,000 connectors costs a bounded message.
   */
  protected override tellConnections(events: readonly ConnectionEvent[]): void {
    if (this.connections === undefined) return;
    for (const event of events) {
      if (this.connectionEvents.length < MAX_CONNECTION_EVENTS) this.connectionEvents.push(event);
      else this.connectionsOmitted++;
    }
    if (events.length > 0) this.scheduleFlush();
  }

  /**
   * Keeps the event of a refused change, when it is one of a connector.
   */
  protected override tellRefused(event: ConnectionEvent | null): void {
    if (event !== null) this.tellConnections([event]);
  }

  /**
   * Keeps a committed change for the activity stream, when the actor reports one.
   */
  protected override record(
    change: Omit<ActivityChange, "board" | "seq" | "blocks" | "blockCount"> & {
      readonly blocks: readonly string[];
    },
  ): void {
    if (this.activity === undefined) return;
    this.changes.push({
      ...change,
      board: this.id,
      seq: this.internalSeq,
      blocks: change.blocks.slice(0, MAX_ACTIVITY_BLOCKS),
      blockCount: change.blocks.length,
    });
  }

  override flush(): void {
    if (this.cancelFlush !== null) {
      this.cancelFlush();
      this.cancelFlush = null;
    }
    // Gather at most one message of each kind, so a subscriber receives a whole batch at once.
    const out: ServerMessage[] = [];
    const committed = this.commits.length > 0;
    if (committed) {
      // A large update goes in parts, each a change a reader imports in a few milliseconds.
      const document = this.board.document;
      out.push(...changeMessages(this.id, document, this.flushed, this.internalSeq, this.commits));
      this.flushed = document.version();
      this.commits = [];
    }
    if (this.changes.length > 0) {
      const changes = this.changes;
      this.changes = [];
      this.activity?.(changes);
    }
    // The relationship index reads the batch in once, if an agent has read it (#1270).
    if (committed) this.relationships.changed();
    if (this.connectionEvents.length > 0) {
      const events = this.connectionEvents;
      const omitted = this.connectionsOmitted;
      this.connectionEvents = [];
      this.connectionsOmitted = 0;
      this.connections?.(batchOf(this.id, this.internalSeq, events, omitted));
    }
    // Only what changed: each client keeps the whole table from when it subscribed (#458).
    const locks = this.internalLocks.takeChanges();
    if (locks !== null) out.push({ type: "locks", board: this.id, ...locks });
    if (this.presenceChanged) {
      out.push({ type: "presence", board: this.id, presence: this.internalPresence() });
      this.presenceChanged = false;
    }
    if (out.length === 0) {
      this.sendMentions();
      return;
    }
    this.lastFlush = this.clock.now();
    for (const member of this.members.values()) {
      for (const message of out) member.client.send(message);
    }
    // After the changes, so an agent finds the comment on the board when it reads it.
    this.sendMentions();
  }

  /**
   * Every lock, for tests and diagnostics.
   */
  locks(): ReturnType<LockTable["list"]> {
    return this.internalLocks.list();
  }

  /**
   * Makes a change of the board's own, a plugin's migration (#1562) or what it lacked (`takeIn`), as
   * one batch every member hears and the vault keeps, as an edit is; `write` edits the board and
   * answers what it touched, or null when it changed nothing.
   */
  writeOwn(write: (board: Board) => Touched | null, step = false): void {
    const touched = this.closed ? null : write(this.board);
    if (touched === null) return;
    const { blocks, connectors, comments, counts } = touched;
    const seq = ++this.internalSeq;
    if (step) this.steppedAt = seq;
    this.textLog.untold(seq, blocks);
    const writer = { session: OWN_SESSION, name: null, seq };
    this.writers.wrote([...blocks, ...connectors.map(connectorKey)], writer);
    const commit = commitOf(OWN_SESSION, 0, seq, blocks, null, []);
    this.commits.push(comments ? { ...commit, comments } : commit);
    if (blocks.length > 0) {
      this.record({ author: null, thread: null, note: null, blocks, counts, at: this.clock.now() });
    }
    this.persistNow();
    this.scheduleFlush();
  }

  /**
   * Takes in what the vault worker holds of this board and the board lacks (#4342), as a change of
   * the board's own, and calls `taken` once it did. What the board holds already changes nothing. One
   * that changes a block a person is typing in waits whole until they are done, and is tried again
   * about once a second: their editor sends a keystroke as a place in the text it shows, and text that
   * came in under it would put that keystroke in the wrong place. The vault worker keeps it either
   * way. An agent's lock holds nothing back, since it can last for minutes.
   */
  takeIn(update: Uint8Array, taken: () => void = () => {}): void {
    this.lacked.push({ update, taken, blocks: null });
    this.takeInLacked();
  }

  /**
   * Takes in what waits, the oldest first, up to one a person is typing in.
   */
  protected takeInLacked(): void {
    for (let next = this.lacked[0]; next !== undefined; next = this.lacked[0]) {
      if (this.internalLocks.list().some(isTyping)) {
        next.blocks ??= blocksTouchedBy(this.board, next.update);
        if (this.internalLocks.blocking(OWN_SESSION, next.blocks).some(isTyping)) return;
      }
      this.lacked.shift();
      const { update, taken } = next;
      this.writeOwn((board) => takeInUpdate(board, update));
      taken();
    }
  }

  /**
   * Stops the actor's timer; pending changes are flushed first.
   */
  close(): void {
    this.closed = true;
    this.cancelReadAhead?.();
    this.cancelReadAhead = null;
    this.flush();
    this.relationships.close();
    this.members.clear();
    this.transactions.end(null);
  }
}

/**
 * Joins the notes a selection answer carries, leaving out the empty ones.
 */
function joinNotes(first: string | null, second: string | null): string | null {
  const notes = [first, second].filter((note): note is string => note !== null);
  return notes.length === 0 ? null : notes.join("; ");
}
