/**
 * @module
 * Which boards stay loaded (#257, docs/architecture/core.md, step 5). A board is loaded while
 * anything uses it: a window watching it, or an agent connected to it. Once its last use ends
 * and IDLE_UNLOAD_MS pass with nothing touching it, it saves and unloads. Loaded boards share a
 * memory budget; past it, the board idle longest unloads first. A board in use never unloads,
 * and a board whose save fails stays loaded, its vault's health saying why, until a later try
 * saves it.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> InUse: loaded while watched or an agent is connected
 *   [*] --> Idle: loaded by a single request
 *   InUse --> Idle: the last use ends
 *   Idle --> InUse: watched or connected again
 *   Idle --> Unloading: IDLE_UNLOAD_MS with no use, or past the budget
 *   Unloading --> [*]: saved and let go
 *   Unloading --> Idle: the save failed, or a use arrived meanwhile
 * ```
 *
 * This file holds only the bookkeeping; the core gives it the function that saves and lets a
 * board go, and the clock, so the tests can move time on by five minutes at once.
 */
import { loggedFallback } from "@notorious/validation/errorReports";

/**
 * How long a board stays loaded after its last use ends: five minutes.
 */
export const IDLE_UNLOAD_MS = 5 * 60_000;

/**
 * The memory the loaded boards may take together by default: 1 GB.
 */
export const BOARD_BUDGET_BYTES = 1024 * 1024 * 1024;

/**
 * What a loaded board costs before its content, in bytes: its board actor and the fixed part of
 * its replicas in the board worker and the vault worker.
 */
export const BOARD_BASE_BYTES = 1.5 * 1024 * 1024;

/**
 * What each byte of a board's saved state costs once loaded when nothing better is known: the
 * state is held as a live Loro document in both the board worker and the vault worker, with its
 * blocks read out in one. Measured by `deno task benchmark:core` (ADR-0414, #1667) at 47 to 110
 * bytes of memory for each byte of state across boards of 200 to 20,000 notes, so 50.
 */
export const BYTES_PER_STATE_BYTE = 50;

/**
 * What the board worker's WebAssembly growth is multiplied by: a board is held as a replica in
 * the board worker, whose growth is reported, and a second of the same state in the vault worker,
 * which is not. Measured by `deno task benchmark:core`, the memory a board takes is 1.9 to 2.0
 * times the growth of one replica's opening.
 */
export const GROWTH_FACTOR = 2;

/**
 * The least growth, in bytes for each byte of saved state, the board worker's report must show
 * to be believed. Memory never shrinks, so a board opened into room an earlier board freed grows
 * the worker by less than it holds, even by nothing; below this the state's own estimate counts.
 */
export const MIN_GROWTH_PER_STATE_BYTE = 4;

/**
 * The memory a board is counted as taking once loaded, from the size of its saved state and,
 * when the board worker saw its memory, how many bytes its WebAssembly memory grew while the
 * board opened (`grownBytes`, #1667). A growth that explains the state (at least
 * MIN_GROWTH_PER_STATE_BYTE for each byte of it) counts as the memory, since it follows a
 * state that decodes to far more or far less than its size says; any other, or none, leaves
 * the state's size at BYTES_PER_STATE_BYTE. An estimate, held to within 25% of memory measured
 * in `deno task benchmark:core`.
 */
export function boardCost(stateBytes: number, grownBytes: number | null = null): number {
  // No byte array is longer than 2^32, so a larger size is a mistake read as the largest.
  const size = Number.isFinite(stateBytes) && stateBytes > 0
    ? Math.min(Math.floor(stateBytes), 2 ** 32)
    : 0;
  const grown = grownBytes !== null && Number.isFinite(grownBytes) && grownBytes > 0
    ? Math.min(Math.floor(grownBytes), 2 ** 32)
    : 0;
  if (grown > 0 && grown >= size * MIN_GROWTH_PER_STATE_BYTE) {
    return BOARD_BASE_BYTES + Math.ceil(grown * GROWTH_FACTOR);
  }
  return BOARD_BASE_BYTES + size * BYTES_PER_STATE_BYTE;
}

/**
 * The clock the residency waits on: the real one, or a test's.
 */
export interface ResidencyClock {
  /**
   * The time now, in milliseconds.
   */
  now(): number;
  /**
   * Runs `run` once `delayMs` pass; answers a function that cancels it.
   */
  schedule(run: () => void, delayMs: number): () => void;
}

/**
 * The real clock.
 */
export const SYSTEM_CLOCK: ResidencyClock = {
  now: () => Date.now(),
  schedule: (run, delayMs) => {
    const timer = setTimeout(run, delayMs);
    return () => clearTimeout(timer);
  },
};

/**
 * Saves a board and lets it go; answers whether it did. `stillIdle` says whether nothing has
 * used the board since the unload began, for checking again after each wait.
 */
export type UnloadBoard = (board: string, stillIdle: () => boolean) => Promise<boolean>;

/**
 * How the residency waits and how much it lets the loaded boards take.
 */
export interface ResidencyOptions {
  readonly unload: UnloadBoard;
  readonly idleMs?: number;
  readonly budgetBytes?: number;
  readonly clock?: ResidencyClock;
}

/**
 * One board the residency knows: loaded, used, or both.
 */
interface Resident {
  /**
   * The memory it is counted as taking; zero until it has loaded.
   */
  cost: number;
  loaded: boolean;
  /**
   * The uses holding it now: watching windows and connected agents.
   */
  holds: number;
  /**
   * When anything last used it, by the clock.
   */
  lastUse: number;
  /**
   * Cancels the idle wait under way, or null when none is.
   */
  timer: (() => void) | null;
  unloading: Promise<boolean> | null;
}

/**
 * Keeps track of which boards are loaded and in use, and unloads the idle ones.
 */
export class BoardResidency {
  readonly #unload: UnloadBoard;
  readonly #idleMs: number;
  readonly #budget: number;
  readonly #clock: ResidencyClock;
  readonly #boards = new Map<string, Resident>();

  constructor(options: ResidencyOptions) {
    this.#unload = options.unload;
    this.#idleMs = Math.max(0, options.idleMs ?? IDLE_UNLOAD_MS);
    this.#budget = Math.max(0, options.budgetBytes ?? BOARD_BUDGET_BYTES);
    this.#clock = options.clock ?? SYSTEM_CLOCK;
  }

  /**
   * Records that a board has loaded, counted as taking `cost` bytes, then unloads idle boards
   * while the loaded ones take more than the budget. The board just loaded is never the one
   * let go for it.
   */
  loaded(board: string, cost: number): void {
    const resident = this.#resident(board);
    resident.loaded = true;
    resident.cost = Number.isFinite(cost) && cost > 0 ? cost : 0;
    resident.lastUse = this.#clock.now();
    if (resident.holds === 0) this.#wait(board, resident);
    this.#keepToBudget(board);
  }

  /**
   * Counts a loaded board or document as taking `cost` bytes now, as measured after it loaded,
   * without counting it as used; past the budget, the one used longest ago unloads first.
   */
  measured(board: string, cost: number): void {
    const resident = this.#boards.get(board);
    if (resident === undefined || !resident.loaded) return;
    resident.cost = Number.isFinite(cost) && cost > 0 ? cost : 0;
    this.#keepToBudget("");
  }

  /**
   * Holds a board loaded until the answered function is called; calling it again does nothing.
   * The board waits IDLE_UNLOAD_MS once its last hold ends.
   */
  use(board: string): () => void {
    const resident = this.#resident(board);
    resident.holds++;
    resident.lastUse = this.#clock.now();
    this.#stopWaiting(resident);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      // The board may have been forgotten meanwhile (its vault let go): nothing is left to do.
      if (this.#boards.get(board) !== resident) return;
      resident.holds = Math.max(0, resident.holds - 1);
      resident.lastUse = this.#clock.now();
      if (resident.holds > 0) return;
      if (resident.loaded) this.#wait(board, resident);
      // A board that never loaded (a hold on an id that is no board) leaves nothing behind.
      else if (resident.unloading === null) this.#boards.delete(board);
    };
  }

  /**
   * A use that holds nothing (a request for the person, an export): the board's idle wait
   * starts again from now.
   */
  touch(board: string): void {
    const resident = this.#boards.get(board);
    if (resident === undefined) return;
    resident.lastUse = this.#clock.now();
    if (resident.holds === 0 && resident.loaded) this.#wait(board, resident);
  }

  /**
   * Forgets a board closed some other way (its vault let go): no wait, no unload.
   */
  forget(board: string): void {
    const resident = this.#boards.get(board);
    if (resident === undefined) return;
    this.#stopWaiting(resident);
    this.#boards.delete(board);
  }

  /**
   * Whether a window or an agent holds the board now.
   */
  inUse(board: string): boolean {
    return (this.#boards.get(board)?.holds ?? 0) > 0;
  }

  /**
   * Whether the board is loaded, as far as the residency knows.
   */
  isLoaded(board: string): boolean {
    return this.#boards.get(board)?.loaded === true;
  }

  /**
   * The unload of a board under way, for a load to wait on before it starts.
   */
  unloading(board: string): Promise<boolean> | null {
    return this.#boards.get(board)?.unloading ?? null;
  }

  /**
   * The memory the loaded boards are counted as taking, in bytes.
   */
  get bytes(): number {
    let total = 0;
    for (const resident of this.#boards.values()) {
      if (resident.loaded && resident.unloading === null) total += resident.cost;
    }
    return total;
  }

  /**
   * The loaded boards, idle longest first.
   */
  get loadedBoards(): string[] {
    return [...this.#boards]
      .filter(([, resident]) => resident.loaded)
      .sort(([, a], [, b]) => a.lastUse - b.lastUse)
      .map(([board]) => board);
  }

  /**
   * Waits for every unload under way; the tests use it after moving the clock on.
   */
  async settled(): Promise<void> {
    const pending = [...this.#boards.values()].flatMap((resident) =>
      resident.unloading === null ? [] : [resident.unloading]
    );
    await Promise.all(pending);
  }

  /**
   * Stops every wait, before the core closes.
   */
  close(): void {
    for (const resident of this.#boards.values()) this.#stopWaiting(resident);
    this.#boards.clear();
  }

  #resident(board: string): Resident {
    let resident = this.#boards.get(board);
    if (resident === undefined) {
      resident = {
        cost: 0,
        loaded: false,
        holds: 0,
        lastUse: this.#clock.now(),
        timer: null,
        unloading: null,
      };
      this.#boards.set(board, resident);
    }
    return resident;
  }

  #stopWaiting(resident: Resident): void {
    resident.timer?.();
    resident.timer = null;
  }

  /**
   * Starts the board's idle wait again from now.
   */
  #wait(board: string, resident: Resident): void {
    this.#stopWaiting(resident);
    resident.timer = this.#clock.schedule(() => {
      resident.timer = null;
      this.#begin(board, resident);
    }, this.#idleMs);
  }

  /**
   * Unloads idle boards, idle longest first, while the loaded ones take more than the budget.
   */
  #keepToBudget(except: string): void {
    for (const board of this.loadedBoards) {
      if (this.bytes <= this.#budget) return;
      const resident = this.#boards.get(board);
      if (board === except || resident === undefined) continue;
      if (resident.holds > 0 || resident.unloading !== null) continue;
      this.#begin(board, resident);
    }
  }

  /**
   * Starts unloading an idle board. One that cannot be let go (its save failed, or a use
   * arrived meanwhile) stays loaded and waits again.
   */
  #begin(board: string, resident: Resident): void {
    if (resident.holds > 0 || resident.unloading !== null || !resident.loaded) return;
    this.#stopWaiting(resident);
    const since = resident.lastUse;
    const stillIdle = () =>
      this.#boards.get(board) === resident && resident.holds === 0 && resident.lastUse === since;
    const unloading = this.#unload(board, stillIdle)
      .catch((error) => loggedFallback(error, false, "core"));
    resident.unloading = unloading;
    void unloading.then((unloaded) => {
      resident.unloading = null;
      if (this.#boards.get(board) !== resident) return;
      if (unloaded) {
        // A use taken while it unloaded keeps its entry; it loads again on that use.
        if (resident.holds === 0) this.#boards.delete(board);
        else resident.loaded = false;
        return;
      }
      if (resident.holds === 0) this.#wait(board, resident);
    });
  }
}
