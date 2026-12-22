/**
 * @module
 * The lock table (docs/architecture/collaboration.md, Locks). A lock covers everything about
 * a block, and locking a frame locks everything inside it. Requests are all or nothing, a
 * refusal names every lock in the way with its holder and expiry, reading is never blocked,
 * and people outrank agents. Locks live only in memory: they are not part of history.
 *
 * Expiry follows the plan:
 * - An editing lock ends after `EDITING_IDLE_MS` with no edit or renewal from its holder, when
 *   its holder ends the edit, or `EDITING_IDLE_MS` after its holder's connection closed.
 * - A person's held lock lasts until they release it or disconnect.
 * - An agent's held lock is a lease of `AGENT_LEASE_MS`, renewed while the agent keeps
 *   working (any request within `AGENT_IDLE_MS`), and never past `AGENT_MAX_HOLD_MS` from
 *   when it was taken, when the agent must ask again.
 */
import { EDITING_LEASE_MS, type LockDetails, type LockKind, type Peer } from "@notorious/protocol";

/**
 * An editing lock ends after this long with no edit or renewal from its holder, and this long
 * after its holder's connection closed (ADR-0187).
 */
export const EDITING_IDLE_MS = EDITING_LEASE_MS;
/**
 * An agent's held lock is a lease this long, renewed while the agent works.
 */
export const AGENT_LEASE_MS = 30_000;
/**
 * An agent with no request for this long stops renewing its leases.
 */
export const AGENT_IDLE_MS = 5 * 60_000;
/**
 * An agent's held lock ends this long after it was taken, renewed or not.
 */
export const AGENT_MAX_HOLD_MS = 30 * 60_000;

/**
 * How the table finds a block's frame, to apply a frame's lock to what it contains.
 */
export interface Hierarchy {
  parentOf(block: string): string | null;
}

interface LockRecord {
  readonly block: string;
  readonly kind: LockKind;
  readonly holder: Peer;
  takenAt: number;
  /**
   * When it ends unless renewed; null for a person's held lock.
   */
  expires: number | null;
}

/**
 * Why a lock request or break was refused.
 */
export interface LockRefusal {
  readonly code: "locked" | "not_allowed";
  readonly message: string;
  readonly locks: readonly LockDetails[];
}

/**
 * How a board's locks changed: the locks taken or replaced, and the blocks whose lock ended.
 */
export interface LockChanges {
  /**
   * Every lock taken or replaced, as clients see it.
   */
  readonly set: readonly LockDetails[];
  /**
   * Every block whose lock ended.
   */
  readonly released: readonly string[];
}

/**
 * The deepest frame nesting walked; deeper chains are treated as broken, as the board does.
 */
const MAX_DEPTH = 64;

function describeLock(record: LockRecord): LockDetails {
  return {
    block: record.block,
    kind: record.kind,
    holder: record.holder,
    expires: record.expires,
  };
}

/**
 * The locks on one board.
 */
export class LockTable {
  readonly #locks = new Map<string, LockRecord>();
  readonly #hierarchy: Hierarchy;
  /**
   * The blocks whose lock was taken, replaced or ended since `takeChanges` last ran.
   */
  readonly #changed = new Set<string>();

  constructor(hierarchy: Hierarchy) {
    this.#hierarchy = hierarchy;
  }

  /**
   * Takes or replaces the lock on `record.block`, as a change every client is told about.
   */
  #put(record: LockRecord): void {
    this.#locks.set(record.block, record);
    this.#changed.add(record.block);
  }

  /**
   * Ends the lock on `block`, as a change every client is told about.
   */
  #drop(block: string): void {
    this.#locks.delete(block);
    this.#changed.add(block);
  }

  /**
   * The blocks from `block` up through every frame that contains it.
   */
  #chain(block: string): string[] {
    const chain: string[] = [];
    const seen = new Set<string>();
    for (let at: string | null = block; at !== null && chain.length <= MAX_DEPTH;) {
      if (seen.has(at)) break;
      seen.add(at);
      chain.push(at);
      at = this.#hierarchy.parentOf(at);
    }
    return chain;
  }

  /**
   * Every lock held by someone other than `session` that stops a change to `blocks`.
   */
  blocking(session: string, blocks: Iterable<string>): LockDetails[] {
    return this.#blockingLocks(session, blocks).map(describeLock);
  }

  /**
   * The locks held by someone other than `session` on `blocks` or on a frame around one, each
   * once, in the order they are first met.
   */
  #blockingLocks(session: string, blocks: Iterable<string>): LockRecord[] {
    // With no lock held by anyone else nothing blocks, so no chain of frames is walked: a change
    // to 10,000 blocks on a board nobody else holds checks nothing per block.
    if (![...this.#locks.values()].some((lock) => lock.holder.session !== session)) return [];
    const found = new Map<string, LockRecord>();
    for (const block of blocks) {
      for (const at of this.#chain(block)) {
        const lock = this.#locks.get(at);
        if (lock !== undefined && lock.holder.session !== session) found.set(at, lock);
      }
    }
    return [...found.values()];
  }

  /**
   * Every lock held by someone else that stops `session` locking `blocks`: one on a block,
   * on a frame around it, or on anything inside it (a frame's lock covers its contents).
   */
  #conflicts(session: string, blocks: readonly string[]): LockDetails[] {
    const found = new Map<string, LockDetails>();
    for (const lock of this.blocking(session, blocks)) found.set(lock.block, lock);
    const wanted = new Set(blocks);
    for (const lock of this.#locks.values()) {
      if (lock.holder.session === session || found.has(lock.block)) continue;
      if (this.#chain(lock.block).some((at) => wanted.has(at))) {
        found.set(lock.block, describeLock(lock));
      }
    }
    return [...found.values()];
  }

  #expiry(kind: LockKind, holder: Peer, takenAt: number, now: number): number | null {
    if (kind === "editing") return now + EDITING_IDLE_MS;
    if (holder.kind === "person") return null;
    return Math.min(now + AGENT_LEASE_MS, takenAt + AGENT_MAX_HOLD_MS);
  }

  /**
   * Locks every block in `blocks` for `holder`, or none of them: the refusal names every lock
   * in the way. A held lock replaces the holder's own editing lock; an editing lock never
   * replaces the holder's own held lock.
   */
  acquire(
    holder: Peer,
    blocks: readonly string[],
    kind: LockKind,
    now: number,
  ): LockRefusal | null {
    this.expire(now);
    const conflicts = this.#conflicts(holder.session, blocks);
    const [first] = conflicts;
    if (first !== undefined) {
      return {
        code: "locked",
        message: `${first.holder.name} holds ${
          conflicts.length === 1 ? `a lock on ${first.block}` : `${conflicts.length} locks`
        } in the way`,
        locks: conflicts,
      };
    }
    // Nothing is in the way, so take every lock. Renewing a lock of the same kind keeps the
    // time it was first taken, so an agent's longest hold counts from then.
    for (const block of blocks) {
      const own = this.#locks.get(block);
      if (own !== undefined && own.kind === "held" && kind === "editing") continue;
      if (own !== undefined && own.kind === kind && own.holder.session === holder.session) {
        // A renewal only moves the end, which clients are not sent (an editor renews every two
        // seconds, and that must not cost every other client a message).
        own.expires = this.#expiry(kind, holder, own.takenAt, now);
        continue;
      }
      const takenAt = own !== undefined && own.kind === kind ? own.takenAt : now;
      this.#put({
        block,
        kind,
        holder,
        takenAt,
        expires: this.#expiry(kind, holder, takenAt, now),
      });
    }
    return null;
  }

  /**
   * Begins, or renews, `holder`'s editing lock on one block (ADR-0187). A block someone else
   * holds, or sits under a frame someone holds, or holds something inside it, refuses with
   * `locked`, saying "Sam is editing this" when the lock in the way is an editing lock on the
   * block itself. Two writers beginning in the same millisecond reach the table one after the
   * other, so the first takes the lock and the second is refused.
   */
  beginEditing(holder: Peer, block: string, now: number): LockRefusal | null {
    const refused = this.acquire(holder, [block], "editing", now);
    if (refused === null) return null;
    const [first] = refused.locks;
    if (first === undefined || first.kind !== "editing" || first.block !== block) return refused;
    return { ...refused, message: `${first.holder.name} is editing this` };
  }

  /**
   * Ends `session`'s editing lock on one block; answers whether it held one. A held lock on
   * the block is left, since ending an edit does not let go of a hold.
   */
  endEditing(session: string, block: string): boolean {
    const lock = this.#locks.get(block);
    if (lock === undefined || lock.kind !== "editing" || lock.holder.session !== session) {
      return false;
    }
    this.#drop(block);
    return true;
  }

  /**
   * Takes or renews editing locks on the blocks a writer just changed. Blocks someone else
   * holds are left alone: the edit was already checked against them.
   */
  touch(holder: Peer, blocks: Iterable<string>, now: number): boolean {
    let changed = false;
    for (const block of blocks) {
      const lock = this.#locks.get(block);
      if (lock !== undefined && lock.holder.session !== holder.session) continue;
      if (lock !== undefined && lock.kind === "held") continue;
      // A renewal only moves the expiry, which clients are not sent, so only a new lock is a
      // change: a writer typing in one note sends no lock message per keystroke.
      if (lock === undefined) {
        changed = true;
        this.#put({ block, kind: "editing", holder, takenAt: now, expires: now + EDITING_IDLE_MS });
      } else {
        lock.expires = now + EDITING_IDLE_MS;
      }
    }
    return changed;
  }

  /**
   * Releases `session`'s locks on `blocks`; answers whether any was held.
   */
  release(session: string, blocks: readonly string[]): boolean {
    let changed = false;
    for (const block of blocks) {
      if (this.#locks.get(block)?.holder.session === session) {
        this.#drop(block);
        changed = true;
      }
    }
    return changed;
  }

  /**
   * Releases every lock `session` holds, as when it leaves a board. With `lapse`, as when its
   * connection closed, an editing lock is kept to run out within `EDITING_IDLE_MS` of `now`,
   * so a person whose connection drops is not shown as gone from a block the instant it does,
   * and only editing locks lapse: a hold ends at once (ADR-0187).
   */
  releaseSession(session: string, lapse = false, now = 0): boolean {
    let changed = false;
    for (const [block, lock] of this.#locks) {
      if (lock.holder.session !== session) continue;
      if (lapse && lock.kind === "editing") {
        const ends = now + EDITING_IDLE_MS;
        lock.expires = lock.expires === null ? ends : Math.min(lock.expires, ends);
      } else {
        this.#drop(block);
        changed = true;
      }
    }
    return changed;
  }

  /**
   * A person breaks the agents' locks that stop them changing `blocks`: a lock on a block, or
   * on a frame around it, as `blocking` finds them (#477), so a break answered done leaves the
   * blocks free to change. A person's lock is never broken by another person (they are asked
   * instead), so a request one stands in the way of breaks nothing.
   */
  breakLocks(by: Peer, blocks: readonly string[], now: number): LockRefusal | null {
    this.expire(now);
    if (by.kind !== "person") {
      return { code: "not_allowed", message: "only a person can break a lock", locks: [] };
    }
    const standing = this.#blockingLocks(by.session, blocks);
    const people = standing.filter((lock) => lock.holder.kind === "person");
    const [person] = people;
    if (person !== undefined) {
      return {
        code: "not_allowed",
        message: `${person.holder.name} is a person; ask them to release it`,
        locks: people.map(describeLock),
      };
    }
    for (const lock of standing) if (lock.holder.kind === "agent") this.#drop(lock.block);
    return null;
  }

  /**
   * Renews the leases of an agent that is still working: called on each request from it. A
   * lease is never renewed past its hold limit.
   */
  renew(session: string, now: number): void {
    for (const lock of this.#locks.values()) {
      if (lock.holder.session !== session || lock.kind !== "held" || lock.expires === null) {
        continue;
      }
      lock.expires = Math.max(
        lock.expires,
        Math.min(now + AGENT_LEASE_MS, lock.takenAt + AGENT_MAX_HOLD_MS),
      );
    }
  }

  /**
   * Drops every lock past its expiry; answers whether any was dropped.
   */
  expire(now: number): boolean {
    let changed = false;
    for (const [block, lock] of this.#locks) {
      this.#followClock(lock, now);
      if (lock.expires !== null && lock.expires <= now) {
        this.#drop(block);
        changed = true;
      }
    }
    return changed;
  }

  /**
   * Brings a lock back within its own lease when the clock was set back since it was taken or
   * renewed, so it ends one lease from now and not as long after as the clock was set back
   * (#3934). No lock is ever granted a longer wait than its lease, so a lock whose end is further
   * off than that was timed on a clock that has since moved.
   */
  #followClock(lock: LockRecord, now: number): void {
    if (lock.takenAt > now) lock.takenAt = now;
    if (lock.expires === null) return;
    const lease = lock.kind === "editing" ? EDITING_IDLE_MS : AGENT_LEASE_MS;
    if (lock.expires - now > lease) lock.expires = now + lease;
  }

  /**
   * Every lock, by block id.
   */
  list(): LockDetails[] {
    return [...this.#locks.values()]
      .sort((left, right) => (left.block < right.block ? -1 : left.block > right.block ? 1 : 0))
      .map(describeLock);
  }

  /**
   * What changed since the last call, as the `locks` message carries it: the locks taken or
   * replaced and the blocks whose lock ended, each sorted by block; null when nothing changed.
   * A block locked and released between two calls is only released.
   */
  takeChanges(): LockChanges | null {
    if (this.#changed.size === 0) return null;
    const blocks = [...this.#changed].sort((left, right) =>
      left < right ? -1 : left > right ? 1 : 0
    );
    this.#changed.clear();
    const set: LockDetails[] = [];
    const released: string[] = [];
    for (const block of blocks) {
      const lock = this.#locks.get(block);
      if (lock === undefined) released.push(block);
      else set.push(describeLock(lock));
    }
    return { set, released };
  }

  /**
   * How many locks are held.
   */
  get size(): number {
    return this.#locks.size;
  }
}
