/**
 * @module
 * How a board keeps its comment threads (#208, ADR-0192). The threads live in the document's
 * `comments` root map, one entry per thread id holding a map of its own: the `anchor` (a plain
 * value, set as a whole), the `createdBy` writer, and a `messages` map from message id to the
 * message. A message is its own entry, so two people replying to one thread at once both keep
 * their reply, and every replica orders the messages by time and then id.
 *
 * The board stamps who wrote a message and when: an edit carries neither. Deleting a block or a
 * connector writes the place its pins were drawn at into each thread pinned to it (`at`), so the
 * pin stays where it was as a free pin, and undoing the removal brings the block back and the pin
 * attaches to it again with no further edit.
 *
 * ```mermaid
 * flowchart LR
 *   ROOT["comments root map: thread id"] --> THREAD["thread map: anchor, createdBy"]
 *   THREAD --> MESSAGES["messages map: message id to message"]
 *   MESSAGES --> READ["threads(): checked, oldest message first"]
 *   REMOVE["A block or connector removed"] --> AT["each pinned thread keeps its place as at"]
 * ```
 */
import { LoroMap } from "loro-crdt";
import {
  authorKey,
  byMessageOrder,
  COMMENT_ANCHOR,
  COMMENT_AUTHOR,
  COMMENT_DRAFT,
  COMMENT_ID,
  COMMENT_MESSAGE,
  COMMENT_THREAD,
  type CommentAnchor,
  type CommentAuthor,
  type CommentDraft,
  type CommentMessage,
  type CommentThread,
  MAX_BOARD_COMMENTS,
  MAX_COMMENT_MESSAGES,
  type PinBlock,
  type PinPlace,
  sameAuthor,
  unreadMessages,
} from "@notorious/protocol";
import { check, number, object } from "@notorious/validation";
import { type CrdtDocument, hasRoot, loroOf } from "./crdt.ts";
import type { BoardProblem } from "./boardTypes.ts";

/**
 * The name of the document's root map that holds the board's comment threads.
 */
export const COMMENTS_ROOT = "comments";

/**
 * What the store reads of the board to place a pin: a block's rectangle and whether a connector
 * is there, and the point a fraction along it.
 */
export interface CommentGeometry {
  block(id: string): PinBlock | undefined;
  hasConnector(id: string): boolean;
  connectorPoint(id: string, along: number): PinPlace | undefined;
}

/**
 * Makes the error a refused comment edit throws: the board's own, with a problem and a message.
 */
export type CommentRefusal = (problem: BoardProblem, message: string) => Error;

/**
 * One stored message read back, or undefined for an entry that is not a message.
 */
function readMessage(id: string, value: unknown): CommentMessage | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const read = check(COMMENT_MESSAGE, {
    id,
    author: Reflect.get(value, "author"),
    text: Reflect.get(value, "text"),
    createdAt: Reflect.get(value, "createdAt"),
    mentions: Reflect.get(value, "mentions") ?? [],
    ...(Reflect.get(value, "editedAt") === undefined
      ? {}
      : { editedAt: Reflect.get(value, "editedAt") }),
  });
  return read.ok ? read.value : undefined;
}

/**
 * The name of the document's root map that holds each person's read points (#209, ADR-0188): one
 * entry per reader, a map from thread id to the id of the last message they read.
 */
export const COMMENT_READS_ROOT = "commentReads";

/**
 * A stored resolution: the message it was made at, who made it and when.
 */
const STORED_RESOLUTION = object({
  message: COMMENT_ID,
  by: COMMENT_AUTHOR,
  at: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
});

/**
 * One stored thread read back, checked: its messages are the ones that read as messages, oldest
 * first and at most MAX_COMMENT_MESSAGES of them (two people replying to a full thread at once
 * can store more; every replica keeps the same first ones). A thread with no message that reads,
 * or an anchor or author that does not, reads as none.
 */
export function readThread(id: string, value: unknown): CommentThread | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const anchor = check(COMMENT_ANCHOR, Reflect.get(value, "anchor"));
  const createdBy = check(COMMENT_AUTHOR, Reflect.get(value, "createdBy"));
  const stored: unknown = Reflect.get(value, "messages");
  if (!anchor.ok || !createdBy.ok || typeof stored !== "object" || stored === null) {
    return undefined;
  }
  const messages: CommentMessage[] = [];
  for (const key of Object.keys(stored)) {
    const message = readMessage(key, Reflect.get(stored, key));
    if (message !== undefined) messages.push(message);
  }
  if (messages.length === 0) return undefined;
  messages.sort(byMessageOrder);
  // A resolution holds only while no message is newer than the one it was made at, so a reply
  // (even one written at the same moment on another replica) reopens the thread on every replica.
  const resolution = check(STORED_RESOLUTION, Reflect.get(value, "resolved"));
  const resolved = resolution.ok && resolution.value.message === messages.at(-1)?.id
    ? { resolved: { by: resolution.value.by, at: resolution.value.at } }
    : {};
  return {
    id,
    anchor: anchor.value,
    createdBy: createdBy.value,
    messages: messages.slice(0, MAX_COMMENT_MESSAGES),
    ...resolved,
  };
}

/**
 * A resolution as it is stored.
 */
function storedResolution(
  message: string,
  by: CommentAuthor,
  at: number,
): Record<string, unknown> {
  return { message, by: { kind: by.kind, name: by.name }, at };
}

/**
 * A message as it is stored: no id (the key is the id) and no field that is undefined.
 */
function storedMessage(message: CommentMessage): Record<string, unknown> {
  return {
    author: { kind: message.author.kind, name: message.author.name },
    text: message.text,
    createdAt: message.createdAt,
    ...(message.editedAt === undefined ? {} : { editedAt: message.editedAt }),
    mentions: message.mentions.map((one) => ({ kind: one.kind, name: one.name })),
  };
}

/**
 * The mentions of a draft, once each and not the writer themself, in the order they were named.
 */
function mentionsOf(draft: CommentDraft): CommentAuthor[] {
  const seen = new Set<string>();
  return draft.mentions.filter((one) => !seen.has(authorKey(one)) && seen.add(authorKey(one)));
}

/**
 * The comment threads of one board's document.
 */
export class CommentStore {
  readonly #document: CrdtDocument;
  readonly #geometry: CommentGeometry;
  readonly #refuse: CommentRefusal;
  /**
   * The threads pinned to each block or connector, as last read, with the document's version
   * then; dropped by every comment write.
   */
  #index: { readonly version: string; readonly pinned: ReadonlyMap<string, string[]> } | null =
    null;
  /**
   * How many of the board's `indexed` runs are open. While one is, only this store's own writes
   * change a pin, and each drops the index, so the index is kept across the run's other edits
   * rather than read again each time they move the document's version (#1324).
   */
  #holding = 0;

  constructor(document: CrdtDocument, geometry: CommentGeometry, refuse: CommentRefusal) {
    this.#document = document;
    this.#geometry = geometry;
    this.#refuse = refuse;
  }

  /**
   * The root map, or null when no thread was ever written and `create` is false. Only a write
   * makes it, as the tags' root: a read that made it would change the document's bytes.
   */
  #root(create: boolean): LoroMap | null {
    const loro = loroOf(this.#document);
    if (!create && !hasRoot(loro, COMMENTS_ROOT)) return null;
    return loro.getMap(COMMENTS_ROOT);
  }

  /**
   * Whether the board has ever held a thread.
   */
  has(): boolean {
    return this.#root(false) !== null;
  }

  /**
   * Every thread, checked, oldest first (by the time of its first message, then its id).
   */
  threads(): CommentThread[] {
    const root = this.#root(false);
    if (root === null) return [];
    const threads: CommentThread[] = [];
    for (const id of root.keys()) {
      const stored = root.get(id);
      const thread = stored instanceof LoroMap ? readThread(id, stored.toJSON()) : undefined;
      if (thread !== undefined) threads.push(thread);
    }
    return threads.sort(byThreadOrder).slice(0, MAX_BOARD_COMMENTS);
  }

  /**
   * One thread, or undefined.
   */
  thread(id: string): CommentThread | undefined {
    const stored = this.#root(false)?.get(id);
    return stored instanceof LoroMap ? readThread(id, stored.toJSON()) : undefined;
  }

  /**
   * The writers who wrote or were mentioned in a message of any thread, once each, by name: the
   * people and agents a mention can name here.
   */
  authors(): CommentAuthor[] {
    const known = new Map<string, CommentAuthor>();
    for (const thread of this.threads()) {
      for (const message of thread.messages) {
        known.set(authorKey(message.author), message.author);
        for (const one of message.mentions) known.set(authorKey(one), one);
      }
    }
    return [...known.values()].sort((first, second) => first.name.localeCompare(second.name));
  }

  /**
   * The stored map of thread `id`, refused `missing` when there is none.
   */
  #map(id: string): LoroMap {
    const stored = this.#root(false)?.get(id);
    if (!(stored instanceof LoroMap)) throw this.#refuse("missing", `no comment thread ${id}`);
    return stored;
  }

  /**
   * The stored messages of a thread map.
   */
  #messagesOf(thread: LoroMap): LoroMap {
    const messages = thread.get("messages");
    if (!(messages instanceof LoroMap)) throw this.#refuse("missing", "the thread has no messages");
    return messages;
  }

  /**
   * Checks an anchor against the board, refusing `missing` for a block or a connector it does not
   * have, and returns it as it is stored (without a stale `at`).
   */
  #checked(anchor: unknown): CommentAnchor {
    const read = check(COMMENT_ANCHOR, anchor, "anchor");
    if (!read.ok) throw this.#refuse("bad_comment", `${read.problem.path} ${read.problem.message}`);
    const value = read.value;
    if (value.type === "block") {
      if (this.#geometry.block(value.block) === undefined) {
        throw this.#refuse("missing", `no block ${value.block}`);
      }
      return { type: "block", block: value.block, x: value.x, y: value.y };
    }
    if (value.type === "connector") {
      if (!this.#geometry.hasConnector(value.connector)) {
        throw this.#refuse("missing", `no connector ${value.connector}`);
      }
      return { type: "connector", connector: value.connector, along: value.along };
    }
    return value;
  }

  /**
   * A message draft checked, refused `bad_comment` when it is not plain text of the allowed length
   * or names too many writers.
   */
  #draft(draft: unknown): CommentDraft {
    const read = check(COMMENT_DRAFT, draft, "message");
    if (!read.ok) throw this.#refuse("bad_comment", `${read.problem.path} ${read.problem.message}`);
    return { id: read.value.id, text: read.value.text, mentions: mentionsOf(read.value) };
  }

  /**
   * Starts a thread with its first message, written by `author` at `now`. Refused `exists` for a
   * thread id in use, `missing` for a block or connector the anchor names that is not there,
   * `bad_comment` for a message or an anchor that does not read, or a board past
   * MAX_BOARD_COMMENTS threads.
   */
  add(id: string, anchor: unknown, draft: unknown, author: CommentAuthor, now: number): void {
    const message = this.#draft(draft);
    const placed = this.#checked(anchor);
    const root = this.#root(true);
    if (root === null) return;
    if (root.get(id) !== undefined) throw this.#refuse("exists", `comment thread ${id} exists`);
    if (root.size >= MAX_BOARD_COMMENTS) {
      throw this.#refuse("bad_comment", `a board holds at most ${MAX_BOARD_COMMENTS} threads`);
    }
    this.#index = null;
    const thread = root.setContainer(id, new LoroMap());
    thread.set("anchor", { ...placed });
    thread.set("createdBy", { kind: author.kind, name: author.name });
    const messages = thread.setContainer("messages", new LoroMap());
    messages.set(message.id, storedMessage({ ...message, author, createdAt: now }));
  }

  /**
   * Adds a message to a thread, written by `author` at `now`. Refused `missing` for no such
   * thread, `exists` for a message id the thread has, and `bad_comment` for a thread of
   * MAX_COMMENT_MESSAGES messages.
   */
  reply(id: string, draft: unknown, author: CommentAuthor, now: number): void {
    const message = this.#draft(draft);
    const messages = this.#messagesOf(this.#map(id));
    if (messages.get(message.id) !== undefined) {
      throw this.#refuse("exists", `message ${message.id} exists`);
    }
    if (messages.size >= MAX_COMMENT_MESSAGES) {
      throw this.#refuse("bad_comment", `a thread holds at most ${MAX_COMMENT_MESSAGES} messages`);
    }
    messages.set(message.id, storedMessage({ ...message, author, createdAt: now }));
  }

  /**
   * Rewrites the text and mentions of a message `author` wrote, stamping the time of the edit.
   * Refused `missing` for no such thread or message and `not_author` for a message someone else
   * wrote.
   */
  edit(id: string, draft: unknown, author: CommentAuthor, now: number): void {
    const message = this.#draft(draft);
    const messages = this.#messagesOf(this.#map(id));
    const stored = readMessage(message.id, messages.get(message.id));
    if (stored === undefined) throw this.#refuse("missing", `no message ${message.id}`);
    if (!sameAuthor(stored.author, author)) {
      throw this.#refuse("not_author", "only the writer of a message edits it");
    }
    messages.set(
      message.id,
      storedMessage({ ...stored, text: message.text, mentions: message.mentions, editedAt: now }),
    );
  }

  /**
   * Takes a message `author` wrote out of its thread; the first message of a thread takes the
   * whole thread with it. Refused `missing` for no such thread or message and `not_author` for a
   * message someone else wrote.
   */
  removeMessage(id: string, messageId: string, author: CommentAuthor): void {
    const thread = this.#map(id);
    const messages = this.#messagesOf(thread);
    const stored = readMessage(messageId, messages.get(messageId));
    if (stored === undefined) throw this.#refuse("missing", `no message ${messageId}`);
    if (!sameAuthor(stored.author, author)) {
      throw this.#refuse("not_author", "only the writer of a message removes it");
    }
    const first = this.thread(id)?.messages[0];
    if (first?.id === messageId || messages.size <= 1) {
      this.remove(id, author);
      return;
    }
    messages.delete(messageId);
  }

  /**
   * Deletes a thread. A writer given must be the one who started it (`not_author` otherwise); null
   * deletes it for the board itself, as an undo of placing it does.
   */
  remove(id: string, author: CommentAuthor | null): void {
    const thread = this.thread(id);
    if (thread === undefined) throw this.#refuse("missing", `no comment thread ${id}`);
    if (author !== null && !sameAuthor(thread.createdBy, author)) {
      throw this.#refuse("not_author", "only the writer who started a thread deletes it");
    }
    this.#index = null;
    this.#root(false)?.delete(id);
  }

  /**
   * Moves a thread's pin: pins it to the board, a block or a connector (`missing` for one that is
   * not there).
   */
  move(id: string, anchor: unknown): void {
    const thread = this.#map(id);
    const placed = this.#checked(anchor);
    this.#index = null;
    thread.set("anchor", { ...placed });
  }

  /**
   * Puts a deleted thread back whole, with its writers and times as they were. For an undo or a
   * redo only; the caller refuses the edit anywhere else. Refused `exists` for a thread id in use.
   */
  restore(thread: unknown): void {
    const read = check(COMMENT_THREAD, thread, "thread");
    if (!read.ok) throw this.#refuse("bad_comment", `${read.problem.path} ${read.problem.message}`);
    const { id, anchor, createdBy, messages } = read.value;
    const root = this.#root(true);
    if (root === null) return;
    if (root.get(id) !== undefined) throw this.#refuse("exists", `comment thread ${id} exists`);
    this.#index = null;
    const map = root.setContainer(id, new LoroMap());
    map.set("anchor", { ...anchor });
    map.set("createdBy", { kind: createdBy.kind, name: createdBy.name });
    const stored = map.setContainer("messages", new LoroMap());
    for (const message of messages) stored.set(message.id, storedMessage(message));
    // A resolved thread comes back resolved, at its newest message.
    const newest = messages.at(-1);
    if (read.value.resolved !== undefined && newest !== undefined) {
      map.set(
        "resolved",
        storedResolution(newest.id, read.value.resolved.by, read.value.resolved.at),
      );
    }
  }

  /**
   * Resolves a thread, `by` a writer at `at`, or reopens it. A resolution is made at the thread's
   * newest message, so any later message reopens it. Resolving a resolved thread, or reopening an
   * open one, changes nothing. Refused `missing` for no such thread.
   */
  resolve(id: string, resolved: boolean, by: CommentAuthor, at: number): void {
    const map = this.#map(id);
    const thread = this.thread(id);
    const newest = thread?.messages.at(-1);
    if (thread === undefined || newest === undefined) return;
    if (!resolved) {
      if (thread.resolved !== undefined) map.delete("resolved");
      return;
    }
    if (thread.resolved === undefined) {
      map.set("resolved", storedResolution(newest.id, by, at));
    }
  }

  /**
   * The map of `reader`'s read points: thread id to the last message read. Made only when `create`
   * is set, so a read never changes the document.
   */
  #readsOf(reader: CommentAuthor, create: boolean): LoroMap | null {
    const loro = loroOf(this.#document);
    if (!create && !hasRoot(loro, COMMENT_READS_ROOT)) {
      return null;
    }
    const root = loro.getMap(COMMENT_READS_ROOT);
    const key = authorKey(reader);
    const stored = root.get(key);
    if (stored instanceof LoroMap) return stored;
    return create ? root.setContainer(key, new LoroMap()) : null;
  }

  /**
   * How far `reader` has read each thread: thread id to the id of the last message read. An entry
   * that is not a pair of ids is left out.
   */
  readPoints(reader: CommentAuthor): Map<string, string> {
    const points = new Map<string, string>();
    const stored = this.#readsOf(reader, false);
    if (stored === null) return points;
    for (const id of stored.keys()) {
      const value = stored.get(id);
      if (
        typeof value === "string" && check(COMMENT_ID, id).ok &&
        check(COMMENT_ID, value).ok
      ) {
        points.set(id, value);
      }
    }
    return points;
  }

  /**
   * Marks a thread read by `reader` up to `message` (the newest when none is given). A read point
   * never moves back: marking an earlier message than the one read already changes nothing. Refused
   * `missing` for no such thread or message.
   */
  markRead(reader: CommentAuthor, id: string, message?: string): void {
    const thread = this.thread(id);
    if (thread === undefined) {
      throw this.#refuse("missing", `no comment thread ${id}`);
    }
    const newest = thread.messages.at(-1);
    const target = message ?? newest?.id;
    const at = thread.messages.findIndex((one) => one.id === target);
    if (target === undefined || at < 0) {
      throw this.#refuse("missing", `no message ${message}`);
    }
    const reads = this.#readsOf(reader, true);
    const held = reads?.get(id);
    const heldAt = typeof held === "string"
      ? thread.messages.findIndex((one) => one.id === held)
      : -1;
    if (heldAt >= at) return;
    reads?.set(id, target);
  }

  /**
   * Marks a thread unread by `reader`: its newest message from another writer reads as new again.
   * The read point goes to the message before it, or goes away when it is the first. A thread with
   * nothing from another writer has nothing to mark. Refused `missing` for no such thread.
   */
  markUnread(reader: CommentAuthor, id: string): void {
    const thread = this.thread(id);
    if (thread === undefined) {
      throw this.#refuse("missing", `no comment thread ${id}`);
    }
    const foreign = thread.messages.findLast((one) => !sameAuthor(one.author, reader));
    if (foreign === undefined) return;
    const before = thread.messages[thread.messages.indexOf(foreign) - 1];
    const reads = this.#readsOf(reader, before !== undefined);
    if (before === undefined) reads?.delete(id);
    else reads?.set(id, before.id);
  }

  /**
   * Marks every thread read by `reader`, up to its newest message. Threads with nothing unread
   * keep their read points.
   */
  markAllRead(reader: CommentAuthor): void {
    const points = this.readPoints(reader);
    for (const thread of this.threads()) {
      if (unreadMessages(thread, points.get(thread.id), reader).length === 0) {
        continue;
      }
      this.markRead(reader, thread.id);
    }
  }

  /**
   * Runs `run` keeping the pin index across its edits, for the board's `indexed` runs: only
   * synchronous work in which nothing but this board's own edits changes the document.
   */
  hold<T>(run: () => T): T {
    this.#holding++;
    try {
      return run();
    } finally {
      this.#holding--;
    }
  }

  /**
   * Drops the pin index, as a revert of the document asks: the edits it undid may have moved
   * pins.
   */
  forget(): void {
    this.#index = null;
  }

  /**
   * The ids of the threads pinned to block or connector `item`. Built once per version of the
   * document, or once per `hold`, so removing 10,000 blocks in one change reads the threads once
   * rather than once per block, which took seconds on a board with comments (#1324).
   */
  pinnedTo(item: string): readonly string[] {
    if (!this.has()) return [];
    if (this.#holding > 0 && this.#index !== null) return this.#index.pinned.get(item) ?? [];
    const version = JSON.stringify(loroOf(this.#document).frontiers());
    if (this.#index?.version !== version) {
      const pinned = new Map<string, string[]>();
      for (const thread of this.threads()) {
        const target = thread.anchor.type === "block"
          ? thread.anchor.block
          : thread.anchor.type === "connector"
          ? thread.anchor.connector
          : null;
        if (target !== null) pinned.set(target, [...(pinned.get(target) ?? []), thread.id]);
      }
      this.#index = { version, pinned };
    }
    return this.#index.pinned.get(item) ?? [];
  }

  /**
   * Writes the place the pins of block or connector `item` are drawn at into their threads, as
   * the item is removed: each pin stays there as a free pin. Call it before the item goes.
   */
  keepPinsOf(item: string): void {
    for (const id of this.pinnedTo(item)) {
      const thread = this.thread(id);
      if (thread === undefined || thread.anchor.type === "board") continue;
      const at = this.#placeOf(thread.anchor);
      if (at === undefined) continue;
      this.#map(id).set("anchor", { ...thread.anchor, at: { x: at.x, y: at.y } });
    }
  }

  /**
   * Where an anchor draws now, or undefined when its block or connector is not there.
   */
  #placeOf(anchor: CommentAnchor): PinPlace | undefined {
    if (anchor.type === "block") {
      const block = this.#geometry.block(anchor.block);
      return block === undefined
        ? undefined
        : { x: block.x + block.w * anchor.x, y: block.y + block.h * anchor.y };
    }
    if (anchor.type === "connector") {
      return this.#geometry.connectorPoint(anchor.connector, anchor.along);
    }
    return { x: anchor.x, y: anchor.y };
  }
}

/**
 * Orders threads oldest first: the earlier first message, then the lower id.
 */
export function byThreadOrder(first: CommentThread, second: CommentThread): number {
  const before = first.messages[0]?.createdAt ?? 0;
  const after = second.messages[0]?.createdAt ?? 0;
  if (before !== after) return before - after;
  return first.id < second.id ? -1 : first.id > second.id ? 1 : 0;
}
