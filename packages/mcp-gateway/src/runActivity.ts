/**
 * @module
 * What Code Mode runs are doing now, for the person to see (#3559, child of #3426): each run of
 * `notorious_run` tells this feed when it starts, writes a line, and how it ends, and the core
 * puts the feed in the app snapshot so the board can draw a preview's difference and the agent's
 * chat can show a running script's last line. The feed holds counts, a last line cut short and at
 * most MAX_DIFFERENCE_IDS block ids, never a script, and keeps at most MAX_RUNS runs. A run that
 * is canceled or whose client disconnects leaves at once and applies nothing; an ended run
 * leaves after ENDED_KEPT_MS. A name or a line from an agent is text, cut and never read as markup.
 *
 * ```mermaid
 * flowchart LR
 *   RUN["notorious_run"] -->|"start, line, end"| FEED["RunActivityFeed"]
 *   FEED -->|"onChange"| CORE["The core"]
 *   CORE -->|"app snapshot: codeModeRuns"| PAGE["The board and the chat"]
 * ```
 */
import { logFailure } from "@notorious/validation/errorReports";

/**
 * The most runs the feed keeps at once, running or ended.
 */
export const MAX_RUNS = 8;

/**
 * The most block ids kept for each of added, changed and removed.
 */
export const MAX_DIFFERENCE_IDS = 200;

/**
 * The longest last line and agent name kept, in UTF-16 units.
 */
export const MAX_ACTIVITY_TEXT = 200;

/**
 * The longest block or board id kept, in UTF-16 units.
 */
export const MAX_ID_UNITS = 64;

/**
 * The fewest milliseconds between two notices to listeners; the last state is always sent.
 */
export const NOTICE_GAP_MS = 100;

/**
 * How long an ended run stays in the feed, in milliseconds.
 */
export const ENDED_KEPT_MS = 60_000;

/**
 * What a preview run would change, as the page draws it.
 */
export interface PreviewActivity {
  readonly board: string | null;
  readonly added: readonly string[];
  readonly changed: readonly string[];
  readonly removed: readonly string[];
}

/**
 * One run as the page is told it.
 */
export interface RunActivity {
  readonly id: number;
  readonly agent: string;
  readonly phase: "running" | "done" | "preview" | "failed";
  readonly lines: number;
  readonly lastLine: string;
  readonly preview?: PreviewActivity;
}

/**
 * A run as the feed keeps it: what the page is told, and the vault the run's key is bound to (null
 * when it names none), which the page is never told.
 */
interface KeptRun extends RunActivity {
  readonly vault: string | null;
}

/**
 * What a run does to the feed: write a line, end, or leave without a trace.
 */
export interface RunHandle {
  line(text: string): void;
  end(outcome: "done" | "preview" | "failed", preview?: PreviewActivity): void;
  /**
   * The run was canceled or its client left: it leaves the feed at once.
   */
  drop(): void;
}

/**
 * Cuts `text` to at most `max` UTF-16 units, the unit the page's schema counts in, and makes what
 * is left well formed: a pair cut in half or a lone surrogate becomes U+FFFD, which is one unit,
 * so the result still fits and the page's schema accepts it.
 */
export function cutUnits(text: string, max: number): string {
  return text.slice(0, max).toWellFormed();
}

/**
 * Keeps at most MAX_DIFFERENCE_IDS ids, each cut to MAX_ID_UNITS units.
 */
function cutIds(ids: readonly string[]): readonly string[] {
  return ids.slice(0, MAX_DIFFERENCE_IDS).map((id) => cutUnits(id, MAX_ID_UNITS));
}

/**
 * What the page is told of a kept run: everything but its vault.
 */
function publicOf(run: KeptRun): RunActivity {
  const { id, agent, phase, lines, lastLine, preview } = run;
  return { id, agent, phase, lines, lastLine, ...(preview === undefined ? {} : { preview }) };
}

/**
 * The runs under way and lately ended, in the order they began.
 */
export class RunActivityFeed {
  readonly #runs = new Map<number, KeptRun>();
  readonly #timers = new Map<number, ReturnType<typeof setTimeout>>();
  readonly #listeners = new Set<() => void>();
  readonly #gapMs: number;
  #gap: ReturnType<typeof setTimeout> | undefined;
  #pending = false;
  #next = 1;

  /**
   * A feed that tells its listeners at most once each `gapMs`.
   */
  constructor(gapMs: number = NOTICE_GAP_MS) {
    this.#gapMs = gapMs;
  }

  /**
   * Calls `listener` each time the feed changes; answers how to stop.
   */
  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  /**
   * The runs now, oldest first.
   */
  view(vault: string | null | undefined = undefined): readonly RunActivity[] {
    const all = [...this.#runs.values()];
    if (vault === undefined) return all.map(publicOf);
    // A window sees the runs of its own vault in full; a run whose vault is not known shows its
    // counts and phase only, since what it printed may be another vault's text; the rest are
    // another vault's and are not shown.
    return all.flatMap((run) => {
      if (run.vault !== null && run.vault === vault) return [publicOf(run)];
      if (run.vault !== null) return [];
      const { id, agent, phase, lines } = run;
      return [{ id, agent, phase, lines, lastLine: "" }];
    });
  }

  /**
   * Forgets every run and stops every timer; nothing is told.
   */
  close(): void {
    for (const timer of this.#timers.values()) clearTimeout(timer);
    this.#timers.clear();
    clearTimeout(this.#gap);
    this.#gap = undefined;
    this.#pending = false;
    this.#runs.clear();
  }

  /**
   * A run begins for `agent`; the oldest run goes when the feed is full.
   */
  start(agent: string, vault: string | null = null): RunHandle {
    const id = this.#next++;
    const name = cutUnits(agent, MAX_ACTIVITY_TEXT);
    this.#runs.set(id, { id, agent: name, vault, phase: "running", lines: 0, lastLine: "" });
    while (this.#runs.size > MAX_RUNS) {
      const oldest = this.#runs.keys().next().value;
      if (oldest === undefined) break;
      this.#remove(oldest);
    }
    this.#told();
    // The handle only ever changes its own run: a line updates the count and the last line, the end
    // keeps what a preview would change (cut), and a drop takes the run out at once.
    return {
      line: (text) =>
        this.#update(
          id,
          (run) => ({ ...run, lines: run.lines + 1, lastLine: cutUnits(text, MAX_ACTIVITY_TEXT) }),
        ),
      end: (outcome, preview) =>
        this.#update(id, (run) => ({
          ...run,
          phase: outcome,
          ...(preview === undefined ? {} : {
            preview: {
              board: preview.board === null ? null : cutUnits(preview.board, MAX_ID_UNITS),
              added: cutIds(preview.added),
              changed: cutIds(preview.changed),
              removed: cutIds(preview.removed),
            },
          }),
        }), true),
      drop: () => {
        if (this.#remove(id)) this.#told();
      },
    };
  }

  #update(id: number, change: (run: KeptRun) => KeptRun, ended = false): void {
    const run = this.#runs.get(id);
    // A run that left, or already ended, takes nothing more.
    if (run === undefined || run.phase !== "running") return;
    this.#runs.set(id, change(run));
    if (ended) {
      const timer = setTimeout(() => {
        if (this.#remove(id)) this.#told();
      }, ENDED_KEPT_MS);
      Deno.unrefTimer(timer);
      this.#timers.set(id, timer);
    }
    this.#told();
  }

  #remove(id: number): boolean {
    clearTimeout(this.#timers.get(id));
    this.#timers.delete(id);
    return this.#runs.delete(id);
  }

  /**
   * Tells the listeners, at most once each NOTICE_GAP_MS: the first change goes at once, and
   * changes inside the gap are told as one when it ends, so the last state is always sent and a
   * flood of lines is not a flood of snapshot rebuilds.
   */
  #told(): void {
    if (this.#gap !== undefined) {
      this.#pending = true;
      return;
    }
    // The gap timer is set first, so a listener that throws can neither skip it nor the listeners
    // after it; the failure goes to the log.
    this.#gap = setTimeout(() => {
      this.#gap = undefined;
      if (!this.#pending) return;
      this.#pending = false;
      this.#told();
    }, this.#gapMs);
    Deno.unrefTimer(this.#gap);
    for (const listener of this.#listeners) {
      try {
        listener();
      } catch (thrown) {
        logFailure(thrown, "core");
      }
    }
  }
}
