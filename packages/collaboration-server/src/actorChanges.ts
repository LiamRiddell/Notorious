/**
 * @module
 *
 * The board actor's members, change application, commands, runs and transactions.
 */
import { type PlanReport } from "@notorious/commands";
import {
  type ActivityChange,
  type BoardOperation,
  type CommandCall,
  type ConnectionEvent,
  connectionEventsOf,
  type HistoryStep,
  MAX_KEPT_NAMES,
  MAX_READ_BLOCKS,
  type PresenceEntry,
  refusal,
  refusedFromCalls,
  refusedFromOperations,
  type RefusedMessage,
  type TransactionStep,
} from "@notorious/protocol";
import { type BoardTransaction, NO_SEQS } from "./boardTransaction.ts";
import { keptReplies } from "./keptReplies.ts";
import { connectorsNamed, leaveOutAbsent, missingConnector } from "./absentItems.ts";
import { connectorKey } from "./blockWriters.ts";
import { countsOfEdits, readdedBy } from "./changeCounts.ts";
import { stepOf, writeCommitMessage } from "./commitMessage.ts";
import { type Entry, type RecordPlace, WriterHistory } from "./history.ts";
import {
  addedBlocks,
  createdBlocks,
  missingBlock,
  OperationError,
  steppedBlocks,
} from "./operationBlocks.ts";
import { applyOperations, blocksNamed } from "./applyOperations.ts";
import { touchedBlocks, withEditedTables } from "./touchedBlocks.ts";
import { MAX_PENDING_MENTIONS, mentionsIn } from "./mentions.ts";
import { commitOf } from "./commits.ts";
import { planPlace, reportFields } from "./planReports.ts";
import { planRun } from "./run.ts";
import { runLabel, type StepReport } from "./stepLabels.ts";
import { stepRefusal } from "./stepRefusal.ts";
import { rebaseOperations, textBlocksIn } from "./textRebase.ts";
import type { Undoes } from "./textSequence.ts";
import { expectationsOf, settleUndo } from "./undoExpectations.ts";
import { NO_RUN, type RunContext } from "./actorOptions.ts";
import { lockHolder, runContextFor } from "./actorOptions.ts";
import {
  type ActorClient,
  type Applied,
  type Current,
  MAX_PLANNED_RUNS,
  type Member,
  RATE_BURST,
  RATE_PER_SECOND,
  type RunOptions,
} from "./actorTypes.ts";
import { BoardActorState } from "./actorState.ts";

/**
 * The board actor's members, change application, commands, runs and transactions.
 */
export abstract class BoardActorChanges extends BoardActorState {
  abstract flush(): void;
  protected abstract internalPresence(): PresenceEntry[];
  protected abstract persistNow(): void;
  protected abstract record(
    change: Omit<ActivityChange, "board" | "seq" | "blocks" | "blockCount"> & {
      readonly blocks: readonly string[];
    },
  ): void;
  protected abstract scheduleFlush(): void;
  protected abstract sendVotes(session?: string): void;
  protected abstract tellConnections(events: readonly ConnectionEvent[]): void;
  protected abstract tellRefused(event: ConnectionEvent | null): void;

  /**
   * The change counter: how many commands have changed the board.
   */
  get seq(): number {
    return this.internalSeq;
  }

  /**
   * How many writers are subscribed.
   */
  get size(): number {
    return this.members.size;
  }

  protected member(session: string): Member | undefined {
    return this.members.get(session);
  }

  protected active(member: Member): void {
    member.lastActivity = this.clock.now();
    if (member.client.peer.kind === "agent") {
      this.internalLocks.renew(member.client.peer.session, member.lastActivity);
    }
  }

  /**
   * Subscribes a writer: sends them the board's state, the locks and who is here.
   */
  subscribe(client: ActorClient, id: number): void {
    const now = this.clock.now();
    // The state must include every change already sent, so pending changes go out first.
    this.flush();
    // Its answers wait for the edits they report to be kept (ADR-0317).
    const held = keptReplies(client, () => this.unkept);
    this.members.set(client.peer.session, {
      client: held,
      history: new WriterHistory(),
      presence: { ...client.peer, cursor: null, selection: [] },
      lastActivity: now,
      floatedAt: Number.NEGATIVE_INFINITY,
      tokens: RATE_BURST,
      written: 0,
      refilledAt: now,
      planned: null,
      broughtAt: new Map(),
    });
    this.internalLocks.expire(now);
    held.send({
      type: "subscribed",
      id,
      board: this.id,
      seq: this.internalSeq,
      state: this.board.document.exportSnapshot(),
      locks: this.internalLocks.list(),
      presence: this.internalPresence(),
    });
    this.presenceChanged = true;
    this.scheduleFlush();
    // A writer who joins while a vote is open is told of it, and has dots like everyone else.
    this.sendVotes(client.peer.session);
  }

  /**
   * Unsubscribes a writer, releasing their locks and their presence. With `lapse`, as when the
   * person's connection closed, an editing lock is left to run out within its lease instead of
   * ending at once (ADR-0187).
   */
  unsubscribe(session: string, lapse = false): boolean {
    const member = this.members.get(session);
    if (member === undefined) return false;
    this.members.delete(session);
    // A run under way when its writer left applies nothing (ADR-0413).
    this.transactions.end(session, true);
    // Only a person's locks lapse: an agent whose connection closed (revoked, or its session
    // over) lets go of everything at once, as a person decided when they revoked it.
    this.internalLocks.releaseSession(
      session,
      lapse && member.client.peer.kind === "person",
      this.clock.now(),
    );
    this.presenceChanged = true;
    this.scheduleFlush();
    // The dots a person placed stay in the vote; the others hear that one fewer is here.
    this.voteShown.delete(session);
    this.sendVotes();
    return true;
  }

  /**
   * True when `session` is subscribed.
   */
  has(session: string): boolean {
    return this.members.has(session);
  }

  /**
   * Takes one token from the writer's budget, or answers how long until there is one.
   */
  protected spend(member: Member): number | null {
    const now = this.clock.now();
    const elapsed = Math.max(0, now - member.refilledAt);
    member.tokens = Math.min(RATE_BURST, member.tokens + (elapsed * RATE_PER_SECOND) / 1000);
    member.refilledAt = now;
    if (member.tokens >= 1) {
      member.tokens -= 1;
      return null;
    }
    return Math.ceil(((1 - member.tokens) * 1000) / RATE_PER_SECOND);
  }

  /**
   * The subscribed writer behind a write request, with one command taken from its budget;
   * undefined, with the refusal sent, when it is over budget.
   */
  protected writer(session: string, id: number): Member | undefined {
    const member = this.member(session);
    if (member === undefined) return undefined;
    this.active(member);
    const wait = this.spend(member);
    if (wait === null) return member;
    member.client.send(
      refusal(id, "rate_limited", "too many commands; wait and send again", [], wait),
    );
    return undefined;
  }

  /**
   * Sends a write's refusal to its writer with the writer's undo and redo depth, which a failed
   * undo has changed (the step it could not apply is dropped).
   */
  protected refuse(member: Member, message: RefusedMessage): void {
    member.client.send({ ...message, history: member.history.sizes });
  }

  /**
   * Answers a write that made a change, with the change's seq and the writer's undo and redo
   * depth after it, so the writer's Undo and Redo buttons are right without asking, and the
   * top-level blocks it added, when it added any, so the writer can select its copies.
   */
  protected done(
    member: Member,
    id: number,
    seq: number | null,
    created: readonly string[] = [],
    step: StepReport | null = null,
    report: PlanReport | null = null,
  ): void {
    const bytes = member.written;
    member.written = 0;
    member.client.send({
      type: "done",
      id,
      seq,
      history: member.history.sizes,
      ...(member.client.peer.kind === "agent" ? { bytes } : {}),
      ...(created.length === 0 ? {} : { created: created.slice(0, MAX_READ_BLOCKS) }),
      ...(step === null ? {} : { touched: step.touched.slice(0, MAX_READ_BLOCKS) }),
      ...(step === null || step.kept.length === 0 ? {} : { kept: step.kept }),
      ...(step === null || step.label === null ? {} : { label: step.label }),
      ...(step === null || step.group === null ? {} : { group: step.group }),
      ...reportFields(report),
    });
  }

  /**
   * Applies edits as one change and answers the edits that undo it with the change's seq; or
   * sends the refusal (a lock in the way, an edit the board refuses) and answers null. The
   * caller records the undo edits, then answers the writer with `done`. `step` says the edits
   * are an undo or a redo, which may put a locked card back into a frame they restore, and whose
   * refusal is told as the step, in words (#839).
   */
  protected internalChange(
    member: Member,
    id: number,
    operations: readonly BoardOperation[],
    note: string | null,
    group: string | null = null,
    undoes: Undoes | null = null,
    step: HistoryStep | null = null,
  ): Applied | null {
    // The board keeps which blocks each frame holds and which connectors touch each block, read
    // once for the whole change: the lock check, the edits' check and their application share
    // them rather than reading the board three times (#653).
    // An agent's change is measured as the bytes it adds to the board's history (#1755).
    const before = member.client.peer.kind === "agent" ? this.board.document.version() : null;
    const applied = this.board.indexed(() =>
      this.applyChange(member, id, operations, note, group, undoes, step)
    );
    if (before !== null && applied !== null) {
      member.written += this.board.document.exportSince(before).byteLength;
    }
    return applied;
  }

  /**
   * The change `internalChange` makes, run while the board keeps its links.
   */
  protected applyChange(
    member: Member,
    id: number,
    operations: readonly BoardOperation[],
    note: string | null,
    group: string | null,
    undoes: Undoes | null,
    historyStep: HistoryStep | null,
  ): Applied | null {
    const { client } = member;
    const now = this.clock.now();
    this.internalLocks.expire(now);
    const touched = touchedBlocks(this.board, operations);
    const blocking = this.internalLocks.blocking(lockHolder(client), touched);
    if (blocking.length > 0) {
      this.refuseLocked(member, id, operations, blocking);
      return null;
    }
    const author = { kind: client.peer.kind, name: client.peer.name };
    const thread = client.thread ?? null;
    // The message names the change's step, so only an open edit session's changes merge.
    const step = stepOf(this.openStep, client.peer.session, group, this.internalSeq + 1);
    const message = writeCommitMessage(author, note, thread, step.step, this.internalRun.link);
    const readded = readdedBy(this.board, operations);
    const inverse = this.applyOrRefuse(member, id, operations, message, now, historyStep);
    if (inverse === null) return null;
    this.openStep = step.open;
    this.internalSeq++;
    this.textLog.append(this.internalSeq, operations, client.peer.session, undoes);
    // What each field the undo sets back reads now, so the undo leaves alone what others change.
    const expectations = expectationsOf(this.board, inverse);
    const changed = [...new Set([...touched, ...addedBlocks(operations)])];
    this.commits.push(
      commitOf(client.peer.session, id, this.internalSeq, changed, note, operations),
    );
    const writer = { session: client.peer.session, name: author.name, seq: this.internalSeq };
    this.writers.wrote(changed, writer);
    // The connectors it drew, changed or removed, with those a removed block took with it (#839).
    this.writers.wrote(connectorsNamed([...operations, ...inverse]).map(connectorKey), writer);
    this.tellConnections(connectionEventsOf(operations, inverse));
    this.record({
      author,
      thread,
      note,
      blocks: withEditedTables(changed, operations),
      counts: countsOfEdits(this.board, operations, inverse, readded),
      at: now,
    });
    this.holdMentions(client.peer.session, operations, author, now);
    // The writer is now editing what it changed (a grouped connection closes with its run, so not).
    const edited = changed.filter((block) => this.board.hasBlock(block));
    if (client.grouped !== true) this.internalLocks.touch(client.peer, edited, now);
    // The change goes to the vault before the writer is told it is done, so a board worker
    // that fails after the answer has already handed it on (ADR-0032). The caller answers.
    this.persistNow();
    this.scheduleFlush();
    return { inverse, seq: this.internalSeq, expectations };
  }

  /**
   * Applies edits to the board and answers the edits that undo them; or tells the writer why the
   * board refuses them and answers null.
   */
  protected applyOrRefuse(
    member: Member,
    id: number,
    operations: readonly BoardOperation[],
    message: string,
    now: number,
    historyStep: HistoryStep | null,
  ): BoardOperation[] | null {
    const { kind, name } = member.client.peer;
    try {
      return applyOperations(
        this.board,
        operations,
        message,
        { kind, name, now, grants: this.internalRun.grants },
        historyStep !== null,
      );
    } catch (error) {
      if (!(error instanceof OperationError)) throw error;
      this.tellRefused(refusedFromOperations(operations, error.reason));
      // A person who pressed undo sent no edits, so the edit's number would mean nothing to them.
      const reason = historyStep === null ? error.message : stepRefusal(historyStep, error.message);
      this.refuse(member, refusal(id, error.reason, reason));
      return null;
    }
  }

  /**
   * Refuses a change that touches blocks others hold locked, naming the first holder.
   */
  protected refuseLocked(
    member: Member,
    id: number,
    operations: readonly BoardOperation[],
    blocking: ReturnType<typeof this.internalLocks.blocking>,
  ): void {
    const [first] = blocking;
    if (first === undefined) return;
    this.tellRefused(refusedFromOperations(operations, "locked"));
    this.refuse(
      member,
      refusal(id, "locked", `${first.holder.name} has ${first.block} locked`, blocking),
    );
  }

  /**
   * Keeps the agents a change's comments mention, to tell them when the batch goes out; past
   * MAX_PENDING_MENTIONS the rest are left for the agent to read from the board.
   */
  protected holdMentions(
    writer: string,
    operations: readonly BoardOperation[],
    author: { readonly kind: "person" | "agent"; readonly name: string },
    now: number,
  ): void {
    const room = MAX_PENDING_MENTIONS - this.mentions.length;
    for (const mention of mentionsIn(operations, this.id, author, now, room)) {
      this.mentions.push({ writer, mention });
    }
  }

  /**
   * Tells each agent connected to this board of the messages that mention it, other than the
   * connection of the writer of the message.
   */
  protected sendMentions(): void {
    const held = this.mentions;
    this.mentions = [];
    for (const { writer, mention } of held) {
      for (const member of this.members.values()) {
        const peer = member.client.peer;
        if (peer.kind === "agent" && peer.name === mention.agent && peer.session !== writer) {
          member.client.send(mention.message);
        }
      }
    }
  }

  /**
   * Where a change just applied stands, for recording its undo: its number, what its undo
   * expects, and how to move an older entry of the same edit session past the changes between.
   */
  protected placeOf(change: Applied, session: string): RecordPlace {
    return {
      base: change.seq,
      expectations: change.expectations,
      link: this.internalRun.link?.group ?? null,
      rebase: (operations, base, from) =>
        this.moved(operations, base, change.seq - 1, { from, to: base, writer: session }),
    };
  }

  /**
   * An entry's edits, written against change `base` and undoing `undoes`, moved to stand at
   * change `upTo`; or null when the log does not hold what they must move past, or moving them
   * would cost too much. When reading back to every change later undos put text back from costs
   * too much, only the entry's own changes are read before its base.
   */
  protected moved(
    operations: readonly BoardOperation[],
    base: number,
    upTo: number,
    undoes: Undoes,
  ): BoardOperation[] | null {
    if (!this.textLog.knows(textBlocksIn(operations), base)) return null;
    const window = this.textLog.window(base, upTo, undoes);
    if (window === null) return null;
    const moved = rebaseOperations(operations, window);
    if (moved !== null || window.before.length === 0) return moved;
    const near = this.textLog.window(base, upTo, undoes, false);
    return near === null ? null : rebaseOperations(operations, near);
  }

  /**
   * An undo entry's edits as they apply now: text edits moved past the typing done since, and
   * field edits whose field someone else has changed since left out (#475), removals of blocks
   * and connectors already gone left out, and connectors to blocks removed since left out
   * (#839), with the change the entry plays backwards exactly when nothing was moved, for the
   * text log, and who made the changes left alone. A string says why nothing of the entry can be
   * applied, naming who changed it when the board knows.
   */
  protected current(entry: Entry, session: string): Current | string {
    const undoes = { from: entry.from, to: entry.base, writer: session };
    const moved = this.moved(entry.operations, entry.base, this.internalSeq, undoes);
    if (moved === null) {
      return this.textLog.knows(textBlocksIn(entry.operations), entry.base)
        ? "too much has been typed since that change to undo it"
        : "edits from before Notorious last stopped came back into it since";
    }
    const settled = settleUndo(this.board, moved, entry.expectations);
    // A removal of an item someone removed already is done, and a connector to a block someone
    // removed cannot be drawn: the rest of the step still applies, so undoing a paste after
    // someone deleted one of its blocks removes the others (#196), and undoing a removal brings
    // the block back without its connector to a block removed since (#839). When nothing else is
    // left, the edits stay, and the undo is refused as `missing`, naming who removed the item.
    const absent = leaveOutAbsent(this.board, settled.kept);
    const operations = absent.kept.length > 0 ? absent.kept : settled.kept;
    const gaveWay = [...settled.overruled, ...absent.ends];
    const kept = this.namesSince(gaveWay, entry.base, session);
    if (operations.length === 0) {
      // Typing someone deleted overrules no field, so the blocks the entry names are asked.
      const [first] = kept.length > 0
        ? kept
        : this.namesSince(blocksNamed(entry.operations), entry.base, session);
      return `${first ?? "someone else"} changed it since`;
    }
    return { operations, undoes, kept: kept.length === 0 && gaveWay.length > 0 ? [null] : kept };
  }

  /**
   * Why a step's edits cannot apply because something they need is gone, naming who removed it
   * since change `since` when the board knows; or null when everything they need is there.
   */
  protected goneReason(
    operations: readonly BoardOperation[],
    since: number,
    session: string,
  ): string | null {
    const block = missingBlock(this.board, operations);
    if (block !== undefined) {
      const [remover] = this.namesSince([block], since, session);
      return `${remover ?? "someone else"} removed that block`;
    }
    const connector = missingConnector(this.board, operations);
    if (connector === undefined) return null;
    const [remover] = this.namesSince([connectorKey(connector)], since, session);
    return `${remover ?? "someone else"} removed that connector`;
  }

  /**
   * The names of the latest writers other than `session` who changed `blocks` after change
   * `since`, once each, at most MAX_KEPT_NAMES of them; a block no writer is remembered for, or that
   * the board changed of its own, adds nothing.
   */
  protected namesSince(blocks: readonly string[], since: number, session: string): string[] {
    const names = new Set<string>();
    for (const block of blocks) {
      const writer = this.writers.since(block, since, session);
      if (writer !== undefined && writer.name !== null) names.add(writer.name);
      if (names.size === MAX_KEPT_NAMES) break;
    }
    return [...names];
  }

  /**
   * Applies a command's edits as one change, or refuses it with the reason.
   */
  command(
    session: string,
    id: number,
    operations: readonly BoardOperation[],
    note: string | null,
  ): void {
    const member = this.writer(session, id);
    if (member === undefined) return;
    const change = this.internalChange(member, id, operations, note);
    if (change === null) return;
    member.history.record(change.inverse, null, this.placeOf(change, member.client.peer.session));
    this.done(member, id, change.seq);
  }

  /**
   * Runs registered edit commands as one change, or refuses the run with the reason. A
   * `group` names the edit session the change belongs to, whose text edits undo as one. A
   * `plannedAt` names the change the commands were planned at: the run is refused as `stale`
   * when a block it changes was changed after it (ADR-0172). A `transaction` applies the calls
   * to that run transaction's working copy instead (ADR-0413), where only its own reads see them.
   * `grants` are the assets the core vouched this run may point at (ADR-0404 §2), never read in
   * a transaction: on the person's run, what the core made or checked; on an agent's, what the
   * core reached through the derived pointer table after stripping whatever the agent sent
   * (agentReach.ts in the core). A `link` naming its group (ADR-0404 §5) is read from the
   * person's session only.
   */
  run(
    session: string,
    id: number,
    calls: readonly CommandCall[],
    note: string | null,
    group: string | null = null,
    plannedAt: number | null = null,
    transaction: string | null = null,
    grants: RunContext["grants"] = [],
    link: RunContext["link"] = null,
  ): void {
    const member = this.writer(session, id);
    if (member === undefined) return;
    if (transaction !== null) {
      this.runIn(member, id, calls, transaction);
      return;
    }
    this.internalRun = runContextFor(member.client, grants, link);
    try {
      // The plan and the change read the same blocks: one handle per block serves both, so a
      // command over 10,000 blocks reads each block's map, kind and lock once (#132, ADR-0127).
      this.board.indexed(() => this.planAndChange(member, id, calls, { note, group, plannedAt }));
    } finally {
      this.internalRun = NO_RUN;
    }
  }

  /**
   * Plans the calls and applies their edits as one change, as `run` does, while the board keeps
   * its handles; a run that plans no edit is done with no change, and a stale plan is refused.
   */
  protected planAndChange(
    member: Member,
    id: number,
    calls: readonly CommandCall[],
    { note, group, plannedAt }: RunOptions,
  ): void {
    let operations: BoardOperation[];
    // What a replace changed and left alone is told with the reply (#1252).
    const place = planPlace(this.id, lockHolder(member.client), this.internalLocks);
    try {
      operations = planRun(this.registry, this.board, calls, place);
    } catch (error) {
      if (!(error instanceof OperationError)) throw error;
      this.tellRefused(refusedFromCalls(calls, error.reason, error.message));
      this.refuse(member, refusal(id, error.reason, error.message));
      return;
    }
    // A run that plans no edit (an arrange with nothing to move) changes nothing: it is done,
    // with no change number and no undo step (#191).
    if (operations.length === 0) {
      this.done(member, id, null, [], null, place.report);
      return;
    }
    if (plannedAt !== null && this.stale(member, operations, plannedAt)) {
      const message = "a block this changes was changed after it was planned";
      this.refuse(member, { ...refusal(id, "stale", message), seq: this.internalSeq });
      return;
    }
    const change = this.internalChange(member, id, operations, note, group);
    if (change === null) return;
    // Past MAX_PLANNED_RUNS a plan's own runs are forgotten, and the next is refused as stale.
    const planned = member.planned;
    if (plannedAt !== null && planned !== null) {
      planned.seqs.add(change.seq);
      if (planned.seqs.size >= MAX_PLANNED_RUNS) planned.seqs.clear();
    }
    member.history.record(change.inverse, group, this.placeOf(change, member.client.peer.session));
    member.history.labelLast(runLabel(this.registry, calls));
    this.done(member, id, change.seq, createdBlocks(operations), null, place.report);
  }

  /**
   * Whether a run planned at change `at` would change a block someone changed after it, other
   * than by this writer's earlier runs of the same plan (ADR-0172). A plan from a change this
   * board has not reached is from a board that is not this one (its worker started again), and
   * is stale.
   */
  protected stale(member: Member, operations: readonly BoardOperation[], at: number): boolean {
    if (at > this.internalSeq) return true;
    if (member.planned?.at !== at) member.planned = { at, seqs: new Set() };
    const own = member.planned.seqs;
    const blocks = [...touchedBlocks(this.board, operations), ...addedBlocks(operations)];
    return blocks.some((block) => this.writers.changedAfter(block, at, own));
  }

  /**
   * The writer's run transaction named `name`, opened now when it holds none; or null, with the
   * refusal sent, when it holds another (one run at a time a writer, ADR-0413).
   */
  protected transactionOf(member: Member, id: number, name: string): BoardTransaction | null {
    const now = this.clock.now();
    const open = this.transactions.of(member.client.peer.session, name, this.internalSeq, now);
    if (open !== null) return open;
    const busy = "another run is under way on this board, or this one ended; wait for it";
    member.client.send(refusal(id, "conflict", busy));
    return null;
  }

  /**
   * Runs calls on a run transaction's working copy (ADR-0413): a lock another writer holds or an
   * edit the copy refuses refuses the calls, and the copy stays as it was.
   */
  protected runIn(member: Member, id: number, calls: readonly CommandCall[], name: string): void {
    const open = this.transactionOf(member, id, name);
    if (open === null) return;
    const { peer } = member.client;
    const place = planPlace(this.id, lockHolder(member.client), this.internalLocks);
    try {
      const run = {
        registry: this.registry,
        place,
        locks: this.internalLocks,
        now: this.clock.now(),
      };
      const applied = open.apply(this.board, calls, peer, run);
      if (Array.isArray(applied)) {
        this.done(member, id, null, createdBlocks(applied), null, place.report);
        return;
      }
      // A lock in the way is told with every lock, as a change refused for one is.
      const why = `${applied.first.holder.name} has ${applied.first.block} locked`;
      this.refuse(member, refusal(id, "locked", why, applied.blocking));
    } catch (error) {
      if (!(error instanceof OperationError)) throw error;
      this.refuse(member, refusal(id, error.reason, error.message));
    }
  }

  /**
   * Commits a run transaction, answers what it would change, or drops it (ADR-0413). Dropping a
   * transaction the writer does not hold is done, since there is nothing to apply; committing or
   * previewing one is refused as `missing`.
   */
  transaction(
    session: string,
    id: number,
    name: string,
    step: TransactionStep,
    note: string | null,
  ): void {
    const member = this.writer(session, id);
    if (member === undefined) return;
    const open = this.transactions.named(session, name);
    if (open === undefined) {
      if (step === "drop") return this.done(member, id, null);
      const why = "that run is not open on this board: it ended, or its writer left";
      return this.refuse(member, refusal(id, "missing", why));
    }
    if (step === "preview") {
      open.used(this.clock.now());
      const difference = open.difference(this.board);
      member.client.send({ type: "done", id, seq: null, difference });
      return;
    }
    this.transactions.end(session);
    if (step === "drop") return this.done(member, id, null);
    this.board.indexed(() => this.commitTransaction(member, id, open, note));
  }

  /**
   * Applies every edit a run transaction holds to the board as one change and one undo step, or
   * refuses the whole run: `stale` when a block it changes was changed by another change since
   * it opened, and whatever the board refuses of its edits as they apply now.
   */
  protected commitTransaction(
    member: Member,
    id: number,
    open: BoardTransaction,
    note: string | null,
  ): void {
    const { operations } = open;
    const big = open.tooBig;
    if (big !== null) return this.refuse(member, refusal(id, "too_large", big));
    if (operations.length === 0) return this.done(member, id, null);
    const blocks = [...touchedBlocks(this.board, operations), ...addedBlocks(operations)];
    if (blocks.some((block) => this.writers.changedAfter(block, open.base, NO_SEQS))) {
      const message = "a block this run changes was changed by someone else while it ran";
      this.tellRefused(refusedFromOperations(operations, "stale"));
      return this.refuse(member, { ...refusal(id, "stale", message), seq: this.internalSeq });
    }
    const change = this.internalChange(member, id, operations, note);
    if (change === null) return;
    member.history.record(change.inverse, null, this.placeOf(change, member.client.peer.session));
    this.done(member, id, change.seq, createdBlocks(operations));
  }

  /**
   * Undoes the writer's last change on this board, or makes its last undone change again.
   */
  history(session: string, id: number, step: HistoryStep): void {
    const member = this.writer(session, id);
    if (member === undefined) return;
    const entry = member.history.take(step);
    if (entry === undefined) {
      this.refuse(member, refusal(id, "missing", `nothing to ${step}`));
      return;
    }
    const across = `can't ${step} across an update of a plugin`;
    if (entry.base < this.steppedAt) return this.refuse(member, refusal(id, "conflict", across));
    const current = this.current(entry, session);
    if (typeof current === "string") {
      this.refuse(member, refusal(id, "conflict", `can't ${step}: ${current}`));
      return;
    }
    // A block or connector someone removed since cannot be set back; the refusal says who.
    const gone = this.goneReason(current.operations, entry.base, session);
    if (gone !== null) {
      this.refuse(member, refusal(id, "missing", `can't ${step}: ${gone}`));
      return;
    }
    const change = this.internalChange(
      member,
      id,
      current.operations,
      step,
      null,
      current.undoes,
      step,
    );
    if (change === null) return;
    const { seq, expectations } = change;
    const place = { base: seq, expectations, link: entry.link };
    member.history.stepped(step, change.inverse, place, entry.label);
    const touched = steppedBlocks(this.board, current.operations);
    const report = { touched, kept: current.kept, label: entry.label, group: entry.link };
    this.done(member, id, seq, [], report);
  }
}
