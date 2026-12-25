/**
 * @module
 * Where a person last looked at each board on this device, and the rules that move that mark
 * (ADR-0719). The mark is what the list of changes "since I last looked" starts from. It is one
 * small setting of the device's own, kept in app state like the board's camera: never in the
 * vault, never synced, never offered to an agent.
 *
 * Only a sign that a person is there moves the mark: a board opened, a pointer or a key, a board
 * left. The core never decides that nobody is there, so a crash, a closed lid and an idle night
 * all come out the same: the mark stays where the person last was. An error may show a change
 * twice; it may not hide one.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Compare: first sign, or ten minutes without one
 *   Compare --> Working: nothing changed, the mark moves to now
 *   Compare --> Listed: others changed something, the mark stays
 *   Working --> Working: a sign, saved at most every 30 s
 *   Working --> Compare: a sign after ten minutes
 *   Listed --> Working: cleared
 *   Working --> Listed: clearing taken back
 * ```
 */
import { BOARD_POINT, type BoardPoint, type ChangedPage, type LookSign } from "@notorious/protocol";
import { boolean, check, checkJson, type Infer, object, unknownValue } from "@notorious/validation";
import { InvalidOperationError, LimitExceededError } from "@notorious/validation/errors";
import type { AppState } from "@notorious/vault";
import { logError } from "@notorious/validation/errorReports";
import { logFailure } from "./failureLog.ts";

/**
 * How long a board goes without a sign of a person before they count as away.
 */
export const LOOK_AWAY_MS = 10 * 60_000;

/**
 * The least time between two saves of the mark while a person works.
 */
export const LOOK_SAVE_MS = 30_000;

/**
 * The longest mark kept, in characters: what fits one app state value. It holds some 1,700
 * devices that wrote without seeing each other, where a board nearly always has one. A longer one
 * is not saved, so the older mark stays; a point with heads left out would list old changes.
 */
export const MAX_LOOK_MARK_LENGTH = 60_000;

/**
 * A mark as it is kept. `standing` says that a list of changes since `point` waits for the person
 * to clear it, and then nothing but clearing moves the mark. It also stands for changes that
 * cannot be placed on a block or a line, which can be the person's own on a board whose history
 * was thinned: a list with no rows and a note is shown once too often, never hidden.
 */
const LOOK_MARK = object({ point: BOARD_POINT, standing: boolean() });

/**
 * Where a person last looked at a board, and whether a list of changes since then stands.
 */
export type LookMark = Infer<typeof LOOK_MARK>;

/**
 * The two clocks the time between signs is read from. The wall clock runs on while the device
 * sleeps and can be set; the steady clock never jumps and can stop during sleep.
 */
export interface LookClock {
  /**
   * The time of day, in milliseconds since the epoch.
   */
  wall(): number;
  /**
   * The time since some fixed moment, in milliseconds.
   */
  steady(): number;
}

/**
 * The device's own clocks.
 */
export const SYSTEM_LOOK_CLOCK: LookClock = {
  wall: () => Date.now(),
  steady: () => performance.now(),
};

/**
 * What the marks need of the core around them.
 */
export interface LastLookedPorts {
  readonly appState: Pick<AppState, "getSetting" | "setSetting" | "dropSettings">;
  readonly clock: LookClock;
  /**
   * The heads of a board's version on disk, every edit made so far saved first; null for a board
   * that is not loaded. A mark names only changes on disk: after a crash the board would not hold
   * any other, and the mark could not be read.
   */
  savedHeads(vault: string, board: string): Promise<readonly string[] | null>;
  /**
   * How much others than the person changed on a board since `point`. Refuses a point the board
   * does not hold, or no longer has the history of, with `core.point-not-held`.
   */
  changedSince(
    vault: string,
    board: string,
    point: BoardPoint,
  ): Promise<Pick<ChangedPage, "total" | "unplaced">>;
  /**
   * Whether the vault is open and holds the board now.
   */
  holds(vault: string, board: string): boolean;
}

/**
 * A moment on both clocks.
 */
interface Moment {
  readonly wall: number;
  readonly steady: number;
}

/**
 * One visit to a board: from its first sign until the last window leaves it.
 */
interface Visit {
  readonly vault: string;
  readonly board: string;
  /**
   * The windows showing the board, each with its last sign.
   */
  readonly windows: Map<string, Moment>;
  /**
   * The mark as kept, null for none, undefined until it was read.
   */
  mark: LookMark | null | undefined;
  /**
   * The mark from before the last clearing, which can be taken back once.
   */
  before: LookMark | null;
  /**
   * The last sign from any window.
   */
  signed: Moment | null;
  /**
   * The sign the mark was last brought up to date for.
   */
  saved: Moment | null;
  /**
   * Whether the person was away, so the mark is compared with the board before it moves.
   */
  unsettled: boolean;
}

/**
 * An id as a part of a setting key: letters and digits, after a letter.
 */
function keyPart(letter: string, id: string): string {
  return `${letter}${id.toLowerCase().replace(/[^a-z0-9]/g, "")}`;
}

/**
 * What the keys of a vault's marks start with. The vault is in the key so forgetting it removes
 * its marks without knowing its boards.
 */
export function lookKeysOf(vault: string): string {
  return `lastLooked.${keyPart("v", vault)}`;
}

/**
 * The app state key a board's mark is kept under.
 */
export function lookKey(vault: string, board: string): string {
  return `${lookKeysOf(vault)}.${keyPart("b", board)}`;
}

/**
 * A mark as it is kept: JSON text.
 */
export function writeLookMark(mark: LookMark): string {
  const text = JSON.stringify({
    point: { heads: mark.point.heads, at: mark.point.at },
    standing: mark.standing,
  });
  if (text.length > MAX_LOOK_MARK_LENGTH) {
    throw new LimitExceededError({
      message: "Too many devices wrote on this board at once to keep where it was last looked at.",
      context: { limit: MAX_LOOK_MARK_LENGTH },
    });
  }
  return text;
}

/**
 * A kept mark, read defensively: anything malformed reads as none, so the board starts a new one.
 */
export function readLookMark(value: unknown): LookMark | null {
  if (typeof value !== "string" || value.length > MAX_LOOK_MARK_LENGTH) return null;
  const read = checkJson(unknownValue(), value);
  if (!read.ok || Array.isArray(read.value)) return null;
  const mark = check(LOOK_MARK, read.value);
  return mark.ok ? mark.value : null;
}

/**
 * The time from `from` to `to`: the longer of what the two clocks say, as each can miss some. A
 * wall clock set back says nothing about how long it was, which counts as forever.
 */
function passed(from: Moment, to: Moment): number {
  const wall = to.wall - from.wall;
  return wall < 0 ? Infinity : Math.max(wall, to.steady - from.steady);
}

/**
 * Whether two versions of one board are the same, given as their heads in any order.
 */
function sameHeads(one: readonly string[], other: readonly string[]): boolean {
  if (one.length !== other.length) return false;
  const heads = new Set(one);
  return other.every((head) => heads.has(head));
}

/**
 * Whether `error` is a board's refusal to list the changes since a point; its `reason` says why.
 */
function isPointNotHeld(error: unknown): error is InvalidOperationError {
  return error instanceof InvalidOperationError && error.code === "core.point-not-held";
}

/**
 * The marks of the boards on this device. Everything done to one board's mark runs in the order
 * it was asked for.
 */
export class LastLooked {
  readonly #ports: LastLookedPorts;
  /**
   * The visits under way, by board.
   */
  readonly #visits = new Map<string, Visit>();
  /**
   * The last thing asked of each board's mark, while something is under way.
   */
  readonly #queues = new Map<string, { readonly vault: string; readonly last: Promise<void> }>();

  constructor(ports: LastLookedPorts) {
    this.#ports = ports;
  }

  /**
   * Takes a sign of the person at a board in `window`, and answers where their list starts, or
   * null when nothing is listed. A mark that can't be read or saved is logged and stays as it
   * was, and the next sign tries again: the board goes on without it.
   */
  async sign(
    vault: string | null,
    board: string,
    window: string,
    sign: LookSign,
  ): Promise<BoardPoint | null> {
    if (sign === "leave") return await this.#leave(board, window);
    if (vault === null || !this.#ports.holds(vault, board)) return null;
    const now = this.#now();
    const visit = this.#visit(vault, board);
    // Whether they were away is settled now, before this sign counts as the last one.
    if (this.#wasAway(visit, window, sign, now)) visit.unsettled = true;
    visit.signed = now;
    visit.windows.set(window, now);
    return await this.#queued(
      visit,
      () => this.#look(visit, now).catch((error: unknown) => void logFailure(error)),
    );
  }

  /**
   * Clears the list of a board as far as `point`, the point it was read at. Changes made after
   * that stay listed. Answers where the list starts now, or null when nothing is left on it.
   */
  async clear(
    vault: string | null,
    board: string,
    point: BoardPoint,
  ): Promise<BoardPoint | null> {
    if (vault === null || !this.#ports.holds(vault, board)) return null;
    const visit = this.#visit(vault, board);
    return await this.#queued(visit, async () => {
      const mark = await this.#read(visit);
      // Nothing is listed: a second window cleared it first, and its clearing can be taken back.
      if (mark === null || !mark.standing) return;
      const next = await this.#decide(visit, point);
      if (next === null) return;
      await this.#keep(visit, next);
      visit.before = mark;
    });
  }

  /**
   * Takes back the last clearing of a board since it was opened. With none to take back the mark
   * stays as it is. Answers where the list starts now.
   */
  async restore(vault: string | null, board: string): Promise<BoardPoint | null> {
    if (vault === null || !this.#ports.holds(vault, board)) return null;
    const visit = this.#visit(vault, board);
    return await this.#queued(visit, async () => {
      await this.#read(visit);
      if (visit.before === null) return;
      await this.#keep(visit, { point: visit.before.point, standing: true });
      visit.before = null;
    });
  }

  /**
   * Takes a window that closed off every board it showed.
   */
  async leaveWindow(window: string): Promise<void> {
    await Promise.all([...this.#visits.keys()].map((board) => this.#leave(board, window)));
  }

  /**
   * Ends a vault's visits, each as its last window would, and waits for everything asked of its
   * marks. The vault is being let go: its boards close with it, and a page that says it left
   * only afterwards finds no worker to ask for the version a mark names.
   */
  async settle(vault: string): Promise<void> {
    for (const [board, visit] of this.#visits) {
      if (visit.vault !== vault) continue;
      for (const window of [...visit.windows.keys()]) void this.#leave(board, window);
      this.#visits.delete(board);
    }
    await Promise.all(
      [...this.#queues.values()].filter((queue) => queue.vault === vault)
        .map((queue) => queue.last),
    );
  }

  /**
   * Removes the marks of boards that were deleted.
   */
  async forgetBoards(vault: string, boards: readonly string[]): Promise<void> {
    await Promise.all(boards.map((board) => {
      this.#visits.delete(board);
      return this.#inTurn(vault, board, () => {
        return this.#ports.appState.setSetting(lookKey(vault, board), null);
      }).catch((error: unknown) => void logFailure(error));
    }));
  }

  /**
   * Removes the marks of every board of a vault the device forgets.
   */
  async forgetVault(vault: string): Promise<void> {
    await this.settle(vault);
    await this.#ports.appState.dropSettings(lookKeysOf(vault));
  }

  /**
   * Takes `window` off a board. The vault is the one the visit started in, since a window that
   * leaves by switching vaults already shows the next.
   */
  async #leave(board: string, window: string): Promise<BoardPoint | null> {
    const visit = this.#visits.get(board);
    if (visit === undefined || !visit.windows.delete(window)) return null;
    if (visit.windows.size === 0) this.#visits.delete(board);
    const now = this.#now();
    const there = visit.signed !== null && passed(visit.signed, now) < LOOK_AWAY_MS;
    const save = async () => {
      const mark = await this.#read(visit);
      if (!there || visit.unsettled || mark?.standing === true) return;
      await this.#keepPresent(visit, now);
    };
    return await this.#queued(
      visit,
      () => save().catch((error: unknown) => void logFailure(error)),
    );
  }

  /**
   * Whether the person was away before this sign: the first sign of a visit, a board opened that
   * no other window was at, or no sign from any window for `LOOK_AWAY_MS`.
   */
  #wasAway(visit: Visit, window: string, sign: LookSign, now: Moment): boolean {
    if (visit.signed === null) return true;
    if (sign === "open") {
      return ![...visit.windows].some(([other, last]) =>
        other !== window && passed(last, now) < LOOK_AWAY_MS
      );
    }
    return passed(visit.signed, now) >= LOOK_AWAY_MS;
  }

  /**
   * Brings the mark up to date for a sign made at `now`. After time away it is compared with the
   * board first, and only then may it move.
   */
  async #look(visit: Visit, now: Moment): Promise<void> {
    const mark = await this.#read(visit);
    if (!visit.unsettled) {
      const due = visit.saved === null || passed(visit.saved, now) >= LOOK_SAVE_MS;
      if (due && mark?.standing !== true) await this.#keepPresent(visit, now);
      return;
    }
    // Taken down before the work, so a sign that finds the person away meanwhile sets it again.
    visit.unsettled = false;
    let settled = false;
    try {
      if (mark === null) {
        settled = await this.#keepPresent(visit, now);
      } else if (mark.standing) {
        settled = true;
      } else {
        const next = await this.#decide(visit, mark.point);
        if (next !== null) {
          await this.#keep(visit, next);
          visit.saved = now;
          settled = true;
        }
      }
    } catch (error) {
      if (!isPointNotHeld(error)) throw error;
      // The board lost the point, as a vault put back from a backup does: a new mark starts here.
      // Logged though it is a refusal, as changes from before the backup can go unlisted.
      logError(error);
      settled = await this.#keepPresent(visit, now);
    } finally {
      if (!settled) visit.unsettled = true;
    }
  }

  /**
   * The mark for a person who has seen everything up to `from`: a list from there when others
   * changed something since, the present otherwise. Null when the board is not loaded. The
   * present is read first, so a change made while the board is compared comes after the mark. A
   * point the board doesn't hold is refused.
   */
  async #decide(visit: Visit, from: BoardPoint): Promise<LookMark | null> {
    const present = await this.#present(visit);
    if (present === null) return null;
    const seen = { point: present, standing: false };
    if (sameHeads(from.heads, present.heads)) return seen;
    try {
      const { total, unplaced } = await this.#ports.changedSince(visit.vault, visit.board, from);
      return total + unplaced > 0 ? { point: from, standing: true } : seen;
    } catch (error) {
      if (!isPointNotHeld(error)) throw error;
      // The board has changed since, but its history from then was thinned: the list says so.
      if (error.context["reason"] === "older") return { point: from, standing: true };
      throw error;
    }
  }

  /**
   * Moves the mark to the board's present version; answers whether it is there now.
   */
  async #keepPresent(visit: Visit, now: Moment): Promise<boolean> {
    const present = await this.#present(visit);
    if (present === null) return false;
    const mark = visit.mark ?? null;
    if (mark === null || !sameHeads(mark.point.heads, present.heads)) {
      await this.#keep(visit, { point: present, standing: false });
    }
    visit.saved = now;
    return true;
  }

  /**
   * The board's present point, as far as it is on disk; null when it is not loaded or empty.
   */
  async #present(visit: Visit): Promise<BoardPoint | null> {
    const at = Math.max(0, Math.trunc(this.#ports.clock.wall()));
    const heads = await this.#ports.savedHeads(visit.vault, visit.board);
    return heads === null || heads.length === 0 ? null : { heads: [...heads], at };
  }

  /**
   * The board's mark, read from app state once a visit. A read that fails is not an absent mark:
   * it throws, so nothing is saved over a mark that may be there.
   */
  async #read(visit: Visit): Promise<LookMark | null> {
    if (visit.mark === undefined) {
      const kept = await this.#ports.appState.getSetting(lookKey(visit.vault, visit.board));
      visit.mark = readLookMark(kept);
    }
    return visit.mark;
  }

  /**
   * Keeps `mark`, unless the board was deleted meanwhile.
   */
  async #keep(visit: Visit, mark: LookMark): Promise<void> {
    if (!this.#ports.holds(visit.vault, visit.board)) return;
    await this.#ports.appState.setSetting(lookKey(visit.vault, visit.board), writeLookMark(mark));
    visit.mark = mark;
  }

  /**
   * The visit to a board under way, or a new one.
   */
  #visit(vault: string, board: string): Visit {
    const under = this.#visits.get(board);
    if (under !== undefined && under.vault === vault) return under;
    const visit: Visit = {
      vault,
      board,
      windows: new Map(),
      mark: undefined,
      before: null,
      signed: null,
      saved: null,
      unsettled: true,
    };
    this.#visits.set(board, visit);
    return visit;
  }

  /**
   * Runs `run` in the board's turn, and answers where its list starts after it.
   */
  async #queued(visit: Visit, run: () => Promise<void>): Promise<BoardPoint | null> {
    let since: BoardPoint | null = null;
    await this.#inTurn(visit.vault, visit.board, async () => {
      await run();
      since = visit.mark?.standing === true ? visit.mark.point : null;
    });
    return since;
  }

  /**
   * Runs `run` once everything asked of the board's mark before it is done, well or not.
   */
  #inTurn(vault: string, board: string, run: () => Promise<void>): Promise<void> {
    const before = this.#queues.get(board)?.last ?? Promise.resolve();
    const turn = before.then(run);
    // The next in line waits for this one and does not hear its failure, which its caller does.
    const last = Promise.allSettled([turn]).then(() => {
      if (this.#queues.get(board)?.last === last) this.#queues.delete(board);
    });
    this.#queues.set(board, { vault, last });
    return turn;
  }

  /**
   * The time on both clocks.
   */
  #now(): Moment {
    return { wall: this.#ports.clock.wall(), steady: this.#ports.clock.steady() };
  }
}
