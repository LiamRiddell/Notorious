/**
 * @module
 *
 * The core's board watching, editing, history, search and thread posts.
 */
import { logFailure } from "./failureLog.ts";
import { loggedFallback } from "@notorious/validation/errorReports";
import { BoardWorkerRestarted } from "./boardPool.ts";
import { ArgumentError, fallbackWhenExpected } from "@notorious/validation/errors";
import { type ContentAddInput, type FoundHits } from "@notorious/commands";
import {
  type BoardPoint,
  type Bring,
  type ChangedPage,
  type ChangedWriter,
  type CommandCall,
  type EditLeasePhase,
  type Floating,
  type HistoryStep,
  MAX_SEARCH_HITS,
  MAX_THREAD_MESSAGE,
  messageText,
  NO_SUGGESTIONS,
  NO_TOKENS,
  type NoteSuggestions,
  type NoteTokens,
  type PresenceTimer,
  ProtocolError,
  type SearchMeasuredReply,
  type SuggestRequest,
  type ThreadMessageView,
  type TokensRequest,
  type VoteStep,
  type WriteResultView,
  type WriterView,
} from "@notorious/protocol";
import type { NoteText } from "@notorious/model";
import { newId } from "@notorious/vault";
import { type NoteWorkedOut } from "@notorious/solve-engine";
import { MAIN_WINDOW } from "./windowSession.ts";
import { refusedCalls } from "./pluginSettings.ts";
import { AttachedVault } from "./attachedVault.ts";
import { voteInput, writeResult } from "./writeResults.ts";
import type { PointerGrant } from "@notorious/protocol/contentPointer";
import { vaultFileIn } from "./vaultFiles.ts";
import { ReplayRefusal, type ReplaySessionView } from "./replayService.ts";
import { resolveRunContent } from "./contentResolve.ts";
import type { GroupLink } from "@notorious/protocol/documentGroup";
import { SAVED_ENTRIES_OFF, type VaultSealing } from "./searchService.ts";
import { personGrants } from "./personGrants.ts";
import { addContentIn } from "./agentContentAdds.ts";
import type { Vouch } from "./agentAddVouch.ts";
import { type AgentWho, runAsAgent } from "./agentWriter.ts";
import { beginThroughOwnLapse } from "./editRetry.ts";
import { VAULT_WORKER_GONE } from "./vaultRefusals.ts";
import type { RunnerScope } from "@notorious/mcp-gateway";
import { READ_ONLY_MESSAGES } from "./boardReadOnly.ts";
import {
  BOARD_WORKER_RESTARTED,
  boardMissing,
  pointNotHeld,
  type ThreadPost,
  type WriteResult,
} from "./appCoreTypes.ts";
import { AppCoreAgents } from "./appCoreAgents.ts";

/**
 * The core's board watching, editing, history, search and thread posts.
 */
export abstract class AppCoreBoards extends AppCoreAgents {
  /**
   * Holds a board loaded while a window watches it (the page follows `board/<id>`), until the
   * answered function is called. A board nobody watches or connects to unloads once idle. The
   * first window's watch also keeps the background previews waiting (#1469).
   */
  watchBoard(board: string, window: string = MAIN_WINDOW): () => void {
    // The first window opening a board is the person at work: the background previews keep out of
    // the core's way for the idle wait, so a switch never shares its turn with a picture (#1469).
    // The hidden render window follows the board it paints, which is not the person.
    if (window === MAIN_WINDOW) this.painter?.noteActivity();
    const release = this.internalResidency.use(board);
    this.watched.set(board, (this.watched.get(board) ?? 0) + 1);
    this.render?.followed(board);
    let released = false;
    return () => {
      // Let go once, however many times the answered function is called.
      if (released) return;
      released = true;
      const left = (this.watched.get(board) ?? 1) - 1;
      if (left > 0) this.watched.set(board, left);
      else this.watched.delete(board);
      release();
    };
  }

  /**
   * The boards loaded now, idle longest first, and the memory they are counted as taking.
   */
  get residency(): { readonly loaded: readonly string[]; readonly bytes: number } {
    return { loaded: this.internalResidency.loadedBoards, bytes: this.internalResidency.bytes };
  }

  /**
   * Waits for every board unload under way. The tests use it after moving their clock on.
   */
  residencySettled(): Promise<void> {
    return this.internalResidency.settled();
  }

  /**
   * Saves an idle board and lets it go: the person's view of it closes, the board worker
   * closes it, and the vault worker saves its last changes and lets it go. A board whose save
   * fails stays loaded, and its vault's health says why; so does one used again meanwhile.
   */
  protected override async unloadBoard(board: string, stillIdle: () => boolean): Promise<boolean> {
    const vault = this.vaultOfBoard(board);
    if (vault === null || !vault.boards.has(board) || !this.internalBoards.isOpen(board)) {
      return true;
    }
    // Saved first, while it is still open: a save that fails loses nothing and keeps it.
    try {
      await vault.thread.flushBoard(board);
    } catch (error) {
      // The page hears why at once rather than at the next health poll, and the log is told.
      logFailure(error);
      const health = await vault.thread.health()
        .catch((failure) => loggedFallback(failure, vault.health, "core", ...VAULT_WORKER_GONE));
      vault.setHealth(health);
      return false;
    }
    if (!stillIdle() || this.attached.get(vault.id) !== vault) return false;
    vault.boards.delete(board);
    this.summaryPorts.get(board)?.close();
    this.summaryPorts.delete(board);
    this.connections.forget(board);
    await this.closeView(board);
    await this.contentViews.release(board).catch((error: unknown) => logFailure(error));
    this.person.forget(board);
    await this.internalBoards.closeBoard(board);
    // Changes made between the save and the close are saved now; if that save fails, the vault
    // worker keeps the board with its changes and the vault's health says why.
    await vault.thread.unloadBoard(board)
      .catch((error) => loggedFallback(error, undefined, "core", ...VAULT_WORKER_GONE));
    return true;
  }

  /**
   * Adds a block with its new content document on a board of `vault`, for the person (`scope` null)
   * or an agent (agentContentAdds.ts).
   */
  protected override addContent(
    input: ContentAddInput,
    vault: string | null,
    window: string,
    scope: RunnerScope | null,
    agent: string | null = null,
  ): Promise<WriteResultView> {
    return addContentIn(
      {
        attached: this.vaultIn(vault, window),
        groups: this.contentGroups,
        enabled: (owner) => this.plugins.host.isEnabled(owner),
        search: this.search,
        host: this.indexHost,
        missing: () => boardMissing("no such board"),
        run: (call, vouch, who) => this.run(...call, vouch, who),
      },
      input,
      scope,
      agent,
    );
  }

  /**
   * An agent's connection to a board of `vault` closed: the vault is let go once nothing else
   * holds it.
   */
  protected override agentLeft(vault: AttachedVault): void {
    vault.agents = Math.max(0, vault.agents - 1);
    void this.release(vault);
  }

  /**
   * Runs registered edit commands on a board as the person, as one change; with `group`, as
   * part of an edit session whose typing undoes as one change. An import's run (`imported`) keeps
   * what it brings in whatever the plugins say, as imports are core (ADR-0362). `grants` are the
   * assets the core vouches the run may point at: "create and point in one run" (pointerGrants.ts).
   */
  async run(
    board: string,
    commands: readonly CommandCall[],
    note: string | null,
    group: string | null = null,
    imported = false,
    grants: readonly PointerGrant[] = [],
    link: GroupLink | null = null,
    vouch: Vouch = personGrants,
    as: AgentWho | null = null,
  ): Promise<WriteResult> {
    const readOnly = this.readOnlyReason(board);
    if (readOnly !== null) {
      return { ok: false, code: "not_allowed", message: READ_ONLY_MESSAGES[readOnly] };
    }
    const hidden = imported ? null : refusedCalls(this.registry, commands);
    if (hidden !== null) return { ok: false, code: hidden.code, message: hidden.message };
    const inContent = imported || as !== null
      ? null
      : await this.person.run(board, commands, group);
    if (inContent !== null) return inContent;
    const lookup = (called: string) => this.registry.get(called);
    const made = await resolveRunContent(this.pasteParts, lookup, board, commands, grants);
    if (!made.ok) return made;
    // The person reads their whole vault: the pictures and files the run names are vouched for.
    const vouched = await vouch(
      this.vaultOfBoard(board)?.thread ?? null,
      made.commands,
      made.grants,
    );
    // An agent's run is made on a connection of its own, as the agent (ADR-0505).
    if (as !== null) {
      return await runAsAgent(this.agentWriterHost, as, board, made.commands, note, vouched, link);
    }
    // A board worker that failed and started again while the run waited for its board answers the
    // run in the words of that restart, the same as one that held the run (#1436, #3898).
    const view = await this.view(board).catch((error) =>
      fallbackWhenExpected(error, null, BoardWorkerRestarted)
    );
    if (view === null) return { ok: false, code: "not_ready", message: BOARD_WORKER_RESTARTED };
    const reply = await view.client.run(board, made.commands, note, group, null, vouched, link);
    view.wrote(reply);
    return this.person.afterBoardRun(board, writeResult(reply));
  }

  /**
   * Which comment messages on a board no other device of the vault is known to hold yet
   * (#943, ADR-0229): how many other devices have a seen mark, and the messages the newest
   * mark of every one of them lacks. A board the vault cannot compare answers none.
   */
  async sync(board: string): Promise<{ others: number; unsynced: string[] }> {
    const view = await this.view(board);
    const thread = this.vaultOfBoard(board)?.thread;
    if (thread === undefined) return { others: 0, unsynced: [] };
    const versions = await thread.boardSync(board);
    return { others: versions.length, unsynced: view.unsyncedMessages(versions) };
  }

  /**
   * Runs one step of the board's dot vote as the person (#1010, ADR-0243). A vote changes no
   * block until it ends, so the answer carries no sequence number; what the person's dots
   * look like arrives as the board's `votes` event.
   */
  async vote(step: VoteStep): Promise<WriteResult> {
    const readOnly = this.readOnlyReason(step.board);
    if (readOnly !== null) {
      return { ok: false, code: "not_allowed", message: READ_ONLY_MESSAGES[readOnly] };
    }
    const view = await this.view(step.board);
    const input = voteInput(step);
    const reply = await view.client.select(step.board, `board.vote.${step.action}`, input);
    if (reply.type === "refused") {
      return { ok: false, code: reply.code, message: reply.message };
    }
    return { ok: true, seq: null };
  }

  /**
   * Undoes the person's last change on a board, or makes their last undone one again.
   */
  override async history(board: string, step: HistoryStep): Promise<WriteResult> {
    const readOnly = this.readOnlyReason(board);
    if (readOnly !== null) {
      return { ok: false, code: "not_allowed", message: READ_ONLY_MESSAGES[readOnly] };
    }
    const inContent = await this.person.step(board, step);
    if (inContent !== null) return inContent;
    const view = await this.view(board);
    const reply = await view.client.history(board, step);
    view.wrote(reply);
    // A command over several documents steps its content halves with the board's (#1673).
    if (reply.type === "done" && typeof reply.group === "string") {
      await this.contentGroups.stepped(step, reply.group);
    }
    return this.person.withDepth(board, writeResult(reply));
  }

  /**
   * Begins editing a block for the person, which takes its editing lock or renews it, or ends
   * the edit (ADR-0187). A board that cannot be written takes no lock.
   */
  async edit(board: string, block: string, phase: EditLeasePhase): Promise<WriteResult> {
    const readOnly = this.readOnlyReason(board);
    if (readOnly !== null) {
      return { ok: false, code: "not_allowed", message: READ_ONLY_MESSAGES[readOnly] };
    }
    const view = await this.view(board);
    const attempt = () => view.client.edit(board, block, phase);
    // A begin refused only by the person's own earlier connection is asked again until that lock
    // has lapsed, so a board opened anew keeps the edit the person had open.
    const reply = phase === "begin"
      ? await beginThroughOwnLapse({
        attempt,
        current: () => view.client.peer?.session,
        isOwn: (session) => this.ownSessions.has(session),
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        now: () => Date.now(),
      })
      : await attempt();
    view.wrote(reply);
    return writeResult(reply);
  }

  /**
   * The person breaks the agents' locks that stop them changing blocks (ADR-0187): the board
   * refuses with `not_allowed` when a person's lock stands in the way, naming them.
   */
  async breakLocks(board: string, blocks: readonly string[]): Promise<WriteResult> {
    const readOnly = this.readOnlyReason(board);
    if (readOnly !== null) {
      return { ok: false, code: "not_allowed", message: READ_ONLY_MESSAGES[readOnly] };
    }
    const view = await this.view(board);
    const reply = await view.client.breakLocks(board, blocks);
    view.wrote(reply);
    return writeResult(reply);
  }

  /**
   * Where the person points on a board, what they have selected, the part of it on their
   * screen (#152), how many times they have asked everyone to come to it (#151), who they bring
   * to their view (#184) and the board timer they run (#993).
   */
  async presence(
    board: string,
    cursor: { x: number; y: number } | null,
    selection: readonly string[],
    view?: WriterView,
    summon?: number,
    bring?: Bring,
    follows?: string,
    chat?: string,
    floating?: Floating,
    timer?: PresenceTimer,
  ): Promise<void> {
    const opened = await this.view(board);
    opened.client.presence(
      board,
      cursor,
      selection,
      view,
      summon,
      bring,
      follows,
      chat,
      floating,
      timer,
    );
    // The notes on the person's screen are worked out before the rest (ADR-0160).
    if (view !== undefined) opened.seen(view);
  }

  /**
   * The words a note's editor offers for the word before the caret (ADR-0161), asked of the
   * note's Solve worker. A note the board does not hold, or one Solve does not work out, is
   * offered nothing; so is any note when its worker fails to answer, since typing goes on.
   */
  async suggest(request: SuggestRequest): Promise<NoteSuggestions> {
    const opened = await this.view(request.board);
    if (!opened.solves(request.note)) return NO_SUGGESTIONS;
    const { note, line, text, at } = request;
    return await this.pool.suggest(note, line, text, at)
      .catch((error) => loggedFallback(error, NO_SUGGESTIONS, "core", ProtocolError));
  }

  /**
   * The category of each part of the lines a note's editor asks about (ADR-0162), asked of the
   * note's Solve worker. A note the board does not hold, or one Solve does not work out, gets no
   * parts; so does any note when its worker fails to answer, and its lines keep their colors.
   */
  async tokens(request: TokensRequest): Promise<NoteTokens> {
    const opened = await this.view(request.board);
    if (!opened.solves(request.note)) return NO_TOKENS;
    return await this.pool.tokens(request.note, request.lines)
      .catch((error) => loggedFallback(error, NO_TOKENS, "core", ProtocolError));
  }

  /**
   * Opens a replay of a board of any attached vault, loaded or not, on a copy of its history
   * the vault worker reads; live editing never waits on it.
   */
  replayOpen(board: string): Promise<ReplaySessionView> {
    // Only a board in a vault's tree: one removed but still loaded has no history to open.
    const vault = [...this.attached.values()].find((attached) => attached.has(board));
    if (vault === undefined) {
      return Promise.reject(new ReplayRefusal("refused", "no open vault holds that board"));
    }
    return this.replay.open(board, vault.id, () => vault.thread.boardHistory(board));
  }

  /**
   * One page of what others than `caller` changed on a board since `point`, newest first
   * (ADR-0712). With no point the answer holds the present one and no rows, which is how a caller
   * gets its first. Each later page passes the first page's `point` as `until`, so the pages
   * agree while others write. The board is one of the vault `vault`, or of the one on screen for
   * null, loaded or not; a point it does not hold is refused, never answered with an empty list.
   */
  async changedSince(
    board: string,
    point: BoardPoint | null,
    page: { readonly until: BoardPoint | null; readonly from: number; readonly count: number },
    caller: ChangedWriter,
    vault: string | null = null,
  ): Promise<ChangedPage> {
    const attached = this.vaultIn(vault);
    if (!attached.has(board)) throw boardMissing("no such board");
    const { until, from, count } = page;
    const answer = await this.replay.changedSince(
      attached.id,
      () => attached.thread.boardHistory(board),
      { point, until, self: caller, from, count },
    );
    if (typeof answer === "string") throw pointNotHeld(answer);
    return answer;
  }

  /**
   * The blocks of `board` matching `query`, best first, for an agent's `board.find`: only when the
   * board is one of the vault the agent's scope names (the one on screen when it names none), and
   * null for any other board, so an agent finds nothing outside its vault. A board of a vault the
   * agent works in is searched whether or not it is the one on screen.
   */
  async agentFind(
    board: string,
    query: string,
    kinds: readonly string[] | null,
    vault: string | null,
  ): Promise<FoundHits | null> {
    const attached = await this.agentVault(vault);
    if (!attached.boardList().some((listed) => listed.id === board)) return null;
    const found = await this.search.query({
      query,
      limit: MAX_SEARCH_HITS,
      kinds,
      boards: [board],
    });
    return { ids: found.hits.map((hit) => hit.id), total: found.total, reading: found.reading };
  }

  /**
   * The results of notes of `board` an agent reads (`board.note.read`, #1742, and
   * `board.export.files`), as the person's board shows them and through the same Solve gate, worked
   * out as a person's export has them (`notesWorkedOut`). A note without any is left out: every one
   * while Solve is off, when nothing is sent to a worker, and one Solve could not work out.
   */
  agentSolve(
    board: string,
    notes: readonly NoteText[],
  ): Promise<ReadonlyMap<string, NoteWorkedOut>> {
    return this.notesWorkedOut(board, notes);
  }

  /**
   * How the vault `id` keeps its files, for its saved search entries (#1485): plain, or encrypted
   * with the key from the key store, which the search worker seals them under. The manifest is read
   * afresh, so a vault converted while the app runs is seen. A vault that is not attached, a
   * manifest that cannot be read and a key the store cannot give all turn the vault's saved
   * entries off rather than saving them in the clear.
   */
  protected override async searchSealing(id: string): Promise<VaultSealing> {
    const attached = this.attached.get(id);
    const facts = attached === undefined ? null : await vaultFileIn(attached.thread.folder);
    if (facts === null) return SAVED_ENTRIES_OFF;
    if (!facts.encrypted) return { encrypted: false };
    // The key is the vault's own, from the key store, as the vault worker was given it.
    const key = await this.vaultKey(id)
      .catch((error: unknown) => loggedFallback(error, null, "core"));
    return { encrypted: true, key };
  }

  /**
   * Tells the search index that vault `id` now keeps its files another way, as after it was
   * converted to an encrypted vault while the app runs (#1485): its plain index files are removed
   * and every board's entries are saved again sealed.
   */
  override searchSealingChanged(id: string): void {
    this.search.sealingChanged(id);
  }

  /**
   * The memory the search worker's index holds now (its heap in bytes, after a collection when
   * the runtime allows one, and its block count), or null before the worker has started. For
   * the search worker benchmark (`benchmarks/searchWorker.ts`).
   */
  searchMemory(): Promise<SearchMeasuredReply | null> {
    return this.search.measure();
  }

  /**
   * Resolves once the search index has read every change made so far: for tests, as
   * `vaultsLetGo` is for the vault's files.
   */
  searchIdle(): Promise<void> {
    return this.search.idle();
  }

  /**
   * The current history of `board` in the attached vault `vault`, for the search index; refused
   * for a board the vault no longer holds.
   */
  protected override async boardState(vault: string, board: string): Promise<Uint8Array> {
    const attached = this.attached.get(vault);
    if (attached === undefined || !attached.has(board)) throw boardMissing("no such board");
    return (await attached.thread.boardHistory(board)).state;
  }

  /**
   * Posts a message to a thread (ADR-0056), in the vault on screen, or in `vault` when an
   * agent's scope names one (attached again when it was let go), answers it as kept, and tells
   * the thread's topic. The text is cleaned (`messageText`); a message with nothing shown in it
   * is refused, and so is a thread the vault cannot hold messages for (one whose id is not a
   * vault id).
   */
  override async threadPost(post: ThreadPost, vault: string | null): Promise<ThreadMessageView> {
    const attached = await this.agentVault(vault);
    const text = messageText(post.text, MAX_THREAD_MESSAGE);
    if (text === "") {
      throw new ArgumentError({
        message: "a message must say something",
        context: { argument: "text" },
      });
    }
    // Messages read in time order, so two posted in one millisecond get times one apart and
    // read in the order they were posted.
    const at = Math.max(Date.now(), this.lastMessageAt + 1);
    this.lastMessageAt = at;
    const message = { id: newId(), author: post.author, at, kind: post.kind, text };
    const kept = await attached.thread.postMessage(post.thread, message);
    this.emit({ type: "thread.message", vault: attached.id, thread: post.thread, message: kept });
    return kept;
  }

  /**
   * Posts the person's message to a thread in the vault on screen: `threadPost` with the
   * person as the author.
   */
  personPost(
    thread: string,
    text: string,
    kind: ThreadMessageView["kind"],
    window: string = MAIN_WINDOW,
  ): Promise<ThreadMessageView> {
    const author = { kind: "person", name: this.options.person } as const;
    return this.threadPost({ thread, text, kind, author }, this.windowVault(window));
  }
}
