/**
 * @module
 * The board's blocks as handles into the CRDT. Finding a block's map and reading its kind each cost
 * a call into the CRDT, and one command over 10,000 blocks reads each block several times: the
 * lock check, the edit's check, the edit itself, its undo and what the undo expects. While the
 * board keeps handles (`Board.indexed`), each block's map and kind are read once and shared by
 * every one of those steps (#199, ADR-0127), and so is each style field, which the undo reads
 * before the edit and what the undo expects reads after, and each lock field, which the plan, the
 * lock check and the undo of a lock edit read. A walk over every block (`Board.lockedBlocks`)
 * keeps what it found, so the steps after it read nothing again (#132).
 *
 * What a block is, which kind, and whether it is locked or folded as made are kept past the
 * command that read them (#1519, ADR-0344): collapsing 10,000 cards twice reads those from the
 * CRDT once, not twice. The board says when a kept handle may not be trusted: `forget` for the
 * blocks an import from another device named, and `drop` for every block when it cannot say which
 * (a revert, a very large import; #1520, ADR-0348). `readAhead` reads a block's handle before the
 * command that needs it, in idle time. A style field is kept for one command only.
 */
import { LoroMap } from "loro-crdt";

/**
 * The keys whose kept values outlive the command that read them: the board reports every write of
 * each (`wrote`), and only the board writes them. Any other key is kept for one command.
 */
const LASTING_KEYS: ReadonlySet<string> = new Set(["locked", "lockedBy", "collapsed"]);

/**
 * The most handles kept between commands; past it they are dropped, which a run of commands naming
 * ids that are not blocks would otherwise grow without end.
 */
export const MAX_KEPT_HANDLES = 400_000;

/**
 * One block's map as kept: the map, or null for no block under the id, its kind once read, the
 * values of the lasting keys read through `stored`, and those of the other keys read in the run
 * numbered `run`.
 */
interface KeptHandle {
  readonly map: LoroMap | null;
  kind: unknown;
  kindRead: boolean;
  lasting: Map<string, unknown> | null;
  values: Map<string, unknown> | null;
  run: number;
}

/**
 * A board's block maps by id, read straight from the CRDT, or kept from the first read while
 * `keep` is in force. A block's kind is set once when it is added and never changed, so a kept
 * kind stays true until the block is removed, which `forget` drops.
 */
export class BlockHandles {
  readonly #blocks: LoroMap;
  /**
   * The handles read, by block id. They are used only while `#active`; between commands they are
   * held, with every write reported to them, for the next command to use if the board says the
   * document is as they left it.
   */
  #kept = new Map<string, KeptHandle>();
  /**
   * Whether handles are in use: from `keep` until `release` or `drop`.
   */
  #active = false;
  /**
   * The number of the command now running, so a value kept for one command is not read in the next.
   */
  #run = 0;

  /**
   * Handles into `blocks`, the board's root map of blocks, keeping nothing yet.
   */
  constructor(blocks: LoroMap) {
    this.#blocks = blocks;
  }

  /**
   * Starts using handles, each from its first read. Only for synchronous work in which nothing
   * but the board's own edits, which call `forget` and `wrote`, changes the document, after the
   * board has checked that the handles held still match the document.
   */
  keep(): void {
    if (this.#active) return;
    this.#active = true;
    this.#run++;
  }

  /**
   * Stops using handles but holds them, for the next command: a block's map, kind and lasting
   * values stay true while only the board writes the document. Drops them all when there are more
   * than MAX_KEPT_HANDLES.
   */
  release(): void {
    this.#active = false;
    if (this.#kept.size > MAX_KEPT_HANDLES) this.#kept = new Map();
  }

  /**
   * Stops using handles and drops every one held, as after a revert, which may bring back blocks
   * under new maps, and after a change the board did not make.
   */
  drop(): void {
    this.#active = false;
    this.#kept = new Map();
  }

  /**
   * Frees every block map held and holds none (#1533): the maps go back now, with their board,
   * never in the runtime's one late batch. A read after this takes a fresh map from the board's
   * root, so nothing freed is ever handed out.
   */
  free(): void {
    const kept = this.#kept;
    this.#active = false;
    this.#kept = new Map();
    for (const handle of kept.values()) handle.map?.free();
  }

  /**
   * How many handles are held between commands.
   */
  get size(): number {
    return this.#kept.size;
  }

  /**
   * Reads block `id` ahead of the command that will need it, as the first read of that command
   * would: its map, its kind and the lasting values a collapse, a lock check and an undo read. Does
   * nothing for a block already held and for an id with no block. Only for the board to call after
   * it has checked that the handles held still match the document, and not while a command runs.
   */
  readAhead(id: string): void {
    if (this.#kept.has(id)) return;
    const value: unknown = this.#blocks.get(id);
    if (!(value instanceof LoroMap)) return;
    this.#kept.set(id, {
      map: value,
      kind: value.get("kind"),
      kindRead: true,
      lasting: new Map<string, unknown>([
        ["locked", value.get("locked")],
        ["collapsed", value.get("collapsed")],
      ]),
      values: null,
      run: this.#run,
    });
  }

  /**
   * Drops the handle kept for `id`, for a block just added or removed under that id.
   */
  forget(id: string): void {
    this.#kept.delete(id);
  }

  /**
   * The map of block `id`, or null when the board holds no map under that id. The id is not
   * checked here; the board checks it before asking.
   */
  map(id: string): LoroMap | null {
    return this.#handle(id).map;
  }

  /**
   * The kind block `id` stores, as stored (any value, unchecked), or undefined for no block.
   */
  kind(id: string): unknown {
    const handle = this.#handle(id);
    if (!handle.kindRead) {
      handle.kind = handle.map?.get("kind");
      handle.kindRead = true;
    }
    return handle.kind;
  }

  /**
   * Keeps `map` as block `id`'s, as a walk over every block just found it, with the value under
   * `key` the walk read and, when the walk read it, the kind (`read.kind`; null for a kind not
   * read). Nothing while no handles are in use, and nothing for a block already kept, whose
   * values may have been written since. `key` must be one whose every write the board reports
   * with `wrote`.
   */
  seen(
    id: string,
    map: LoroMap,
    key: string,
    value: unknown,
    read: { readonly kind: unknown } | null,
  ): void {
    if (!this.#active || this.#kept.has(id)) return;
    const values = new Map([[key, value]]);
    this.#kept.set(id, {
      map,
      kind: read?.kind,
      kindRead: read !== null,
      lasting: LASTING_KEYS.has(key) ? values : null,
      values: LASTING_KEYS.has(key) ? null : values,
      run: this.#run,
    });
  }

  /**
   * What block `id` stores under `key`, or undefined for no block or no value. While handles are
   * in use, each key is read once and then answered from what was read or written since: only for
   * keys every write of which the board reports with `wrote`, which the style and lock keys are.
   * A lasting key stays read between commands; any other is read again in the next.
   */
  stored(id: string, key: string): unknown {
    const handle = this.#handle(id);
    if (handle.map === null) return undefined;
    if (!this.#active) return handle.map.get(key);
    const values = this.#valuesFor(handle, key);
    if (values.has(key)) return values.get(key);
    const value: unknown = handle.map.get(key);
    values.set(key, value);
    return value;
  }

  /**
   * Notes that the board wrote `value` under `key` of block `id`, or undefined for a key it
   * deleted, so a value kept for it reads as written.
   */
  wrote(id: string, key: string, value: unknown): void {
    const handle = this.#kept.get(id);
    if (handle === undefined) return;
    if (LASTING_KEYS.has(key)) handle.lasting?.set(key, value);
    else if (handle.run === this.#run) handle.values?.set(key, value);
  }

  /**
   * The map in which `key` of `handle` is kept: the lasting one, or the one for this command.
   */
  #valuesFor(handle: KeptHandle, key: string): Map<string, unknown> {
    if (LASTING_KEYS.has(key)) return (handle.lasting ??= new Map());
    if (handle.run !== this.#run || handle.values === null) {
      handle.run = this.#run;
      handle.values = new Map();
    }
    return handle.values;
  }

  /**
   * The handle for `id`: the one held while handles are in use, or read now (and held, while they
   * are).
   */
  #handle(id: string): KeptHandle {
    if (this.#active) {
      const kept = this.#kept.get(id);
      if (kept !== undefined) return kept;
    }
    const value: unknown = this.#blocks.get(id);
    const handle: KeptHandle = {
      map: value instanceof LoroMap ? value : null,
      kind: undefined,
      kindRead: false,
      lasting: null,
      values: null,
      run: this.#run,
    };
    if (this.#active) this.#kept.set(id, handle);
    return handle;
  }
}
