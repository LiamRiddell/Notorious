/**
 * @module
 * What a block header says about the block's other states (design specification 3.3): who else
 * holds it, drawn as the pill's edge in the holder's color and the holder's mark after the title,
 * whether the find bar matched it, drawn as an edge in the find color (heavier for the current
 * match), and the lock a block carries, drawn as a lock glyph after the title. The scene works
 * the first two out from the locks it was told and the matches it was told, once per block that
 * shows a header, and hands back the same small object while nothing changed, so a pan allocates
 * nothing and a label found unchanged is handed back whole.
 *
 * ```mermaid
 * flowchart LR
 *   LOCKS["Locks: who holds which block"] --> SOURCE["HeaderMarkSource.of(id)"]
 *   FOUND["Find matches and the current one"] --> SOURCE
 *   SOURCE -->|"pooled HeaderMarks"| LABEL["Drawn header: holder, find"]
 *   LABEL --> LAYER["Name label layer: edge color, holder mark, lock glyph"]
 * ```
 */
import { PEER_TOKENS, peerIndex } from "./sceneTheme.ts";

/**
 * Whether the find bar matched a block: not at all, as one of its matches, or as the match it is
 * on now.
 */
export type FindMark = "none" | "match" | "current";

/**
 * Who else holds a block, as its header shows them: their color (a kit tone token as a CSS
 * value), the letter their mark draws, whether they are an agent, and the name the tooltip and a
 * screen reader give.
 */
export interface HolderMark {
  readonly color: string;
  readonly letter: string;
  readonly agent: boolean;
  readonly name: string;
}

/**
 * What a header shows about a block besides its name: the holder, if someone else has it, and
 * whether the find bar matched it.
 */
export interface HeaderMarks {
  readonly holder: HolderMark | null;
  readonly find: FindMark;
}

/**
 * A block nobody else holds and the find bar did not match: what almost every header shows.
 */
export const NO_MARKS: HeaderMarks = Object.freeze({ holder: null, find: "none" });

/**
 * The first letter or digit of `text` in capitals, or empty when it has none to draw (punctuation,
 * marks and invisible characters have no letter).
 */
export function markOf(text: string): string {
  const first = Array.from(text.trim()).find((character) => /[\p{L}\p{N}]/u.test(character));
  return first === undefined ? "" : first.toLocaleUpperCase("en");
}

/**
 * The most holders and combinations kept before the stores start again, a board's worth.
 */
const MOST_KEPT = 4096;

/**
 * The holders made so far, by session, kind and name.
 */
const HOLDERS = new Map<string, HolderMark>();

/**
 * The marks made so far, by holder then find state, so the same two always give the same object.
 */
const COMBINATIONS = new WeakMap<object, Map<FindMark, HeaderMarks>>();

/**
 * The mark of who holds a block: the color the session always gets (the same hash the cursors
 * use), the first letter of the name, and whether it is an agent. The same holder gives the same
 * object.
 */
export function holderMark(
  session: string,
  name: string,
  kind: "person" | "agent" | undefined,
): HolderMark {
  const key = `${session}\u0000${kind ?? ""}\u0000${name}`;
  const known = HOLDERS.get(key);
  if (known !== undefined) return known;
  if (HOLDERS.size >= MOST_KEPT) HOLDERS.clear();
  const token = PEER_TOKENS[peerIndex(session)] ?? "--selection";
  const made = Object.freeze({
    color: `var(${token})`,
    letter: markOf(typeof name === "string" ? name : ""),
    agent: kind === "agent",
    name: typeof name === "string" ? name : "",
  });
  HOLDERS.set(key, made);
  return made;
}

/**
 * The marks for a holder (or none) and a find state, pooled.
 */
export function marksFor(holder: HolderMark | null, find: FindMark): HeaderMarks {
  if (holder === null && find === "none") return NO_MARKS;
  const owner = holder ?? NO_MARKS;
  let byFind = COMBINATIONS.get(owner);
  if (byFind === undefined) {
    byFind = new Map();
    COMBINATIONS.set(owner, byFind);
  }
  const known = byFind.get(find);
  if (known !== undefined) return known;
  const made = Object.freeze({ holder, find });
  byFind.set(find, made);
  return made;
}

/**
 * One lock as the scene was told it: the block, and who holds it.
 */
export interface HeldBlock {
  readonly block: string;
  readonly holder: {
    readonly session: string;
    readonly name: string;
    readonly kind?: "person" | "agent";
  };
}

/**
 * The find bar's matches as the scene was told them.
 */
export interface FoundBlocks {
  readonly ids: ReadonlySet<string>;
  readonly current: string | null;
}

/**
 * Works out each block's header marks from the locks and matches the scene holds: the holders by
 * block are read from the locks once per list handed in, so asking for a block's marks is a map
 * read, and a board with no locks and no matches answers without a read.
 */
export class HeaderMarkSource {
  readonly #locks: () => readonly HeldBlock[];
  readonly #session: () => string;
  readonly #found: () => FoundBlocks | null;
  #cached: readonly HeldBlock[] | null = null;
  #cachedSession = "";
  #told: readonly HeldBlock[] = [];
  #toldSession = "";
  #holders = new Map<string, HolderMark>();

  /**
   * A source reading the scene's locks, its own session and its matches when asked.
   */
  constructor(
    locks: () => readonly HeldBlock[],
    session: () => string,
    found: () => FoundBlocks | null,
  ) {
    this.#locks = locks;
    this.#session = session;
    this.#found = found;
  }

  /**
   * Who else holds block `id` and whether they are a person or an agent, or undefined when nobody
   * else does: the first lock on it, unless it is the person's own.
   */
  holderOf(id: string): { readonly name: string; readonly kind?: "person" | "agent" } | undefined {
    const lock = this.#locks().find((entry) => entry.block === id);
    if (lock === undefined || lock.holder.session === this.#session()) return undefined;
    const { name, kind } = lock.holder;
    return kind === undefined ? { name } : { name, kind };
  }

  /**
   * Whether `locks` told with `session` change any header's marks from the list last asked about:
   * another holder, another block, a holder's name or kind, or whose session is the person's own.
   * The scene draws its names again when they do, and not when the same locks are told again.
   */
  changed(locks: readonly HeldBlock[], session: string): boolean {
    const before = this.#told;
    const beforeSession = this.#toldSession;
    this.#told = locks;
    this.#toldSession = session;
    if (before === locks) return beforeSession !== session;
    if (before.length !== locks.length || beforeSession !== session) return true;
    return before.some((lock, index) => {
      const next = locks[index];
      return next === undefined || lock.block !== next.block ||
        lock.holder.session !== next.holder.session || lock.holder.name !== next.holder.name ||
        lock.holder.kind !== next.holder.kind;
    });
  }

  /**
   * The marks of block `id`: held by someone else (a lock of the person's own session is not
   * shown), and matched or not.
   */
  of(id: string): HeaderMarks {
    const found = this.#found();
    const find: FindMark = found === null || !found.ids.has(id)
      ? "none"
      : found.current === id
      ? "current"
      : "match";
    const locks = this.#locks();
    if (locks.length === 0) return marksFor(null, find);
    return marksFor(this.#holdersOf(locks).get(id) ?? null, find);
  }

  /**
   * The holders by block of `locks`, kept until the list or the person's session changes.
   */
  #holdersOf(locks: readonly HeldBlock[]): ReadonlyMap<string, HolderMark> {
    const session = this.#session();
    if (this.#cached === locks && this.#cachedSession === session) return this.#holders;
    const holders = new Map<string, HolderMark>();
    for (const lock of locks) {
      if (lock.holder.session === session) continue;
      holders.set(lock.block, holderMark(lock.holder.session, lock.holder.name, lock.holder.kind));
    }
    this.#cached = locks;
    this.#cachedSession = session;
    this.#holders = holders;
    return holders;
  }
}
