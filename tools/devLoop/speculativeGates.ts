/**
 * @module
 * Starts the light checks while the agent is still finishing its answer (ADR-0638). The agent's
 * last edit is usually followed by seconds of summary text that changes no file, and the checks only
 * need the files. This watches the agent's stream: once every edit it made has been written and the
 * stream goes quiet for a moment, the checks start on the files edited so far. When the run ends the
 * result is used only if nothing could have changed a file since: no further edit, no shell command,
 * and the files the loop settles on are exactly the files that were checked. Any doubt runs the
 * checks again from scratch, so the answer the owner reads is never from a stale tree.
 */
import { ownField } from "@notorious/validation";
import { loggedFallback } from "@notorious/validation/errorReports";
import { EDIT_TOOLS } from "./editTools.ts";
import { type GateResult, type GateRunner } from "./gates.ts";
import { type TouchedFile } from "./snapshot.ts";

/**
 * How long the stream must be quiet after the last edit was written before the checks start.
 */
export const SPECULATION_QUIET_MS = 150;

/**
 * The tools that only read, which cannot change a file and so do not make a result stale.
 */
const READ_ONLY_TOOLS: ReadonlySet<string> = new Set(["Read", "Grep", "Glob", "TodoWrite"]);

/**
 * A check run begun before the agent finished.
 */
interface Started {
  readonly generation: number;
  readonly paths: readonly string[];
  readonly results: Promise<GateResult[]>;
  failed: boolean;
}

/**
 * Watches one run's stream and runs the checks early when it is safe to.
 */
export class SpeculativeGates {
  readonly #root: string;
  readonly #gates: GateRunner;
  readonly #quietMs: number;
  readonly #toRepositoryPath: (file: string) => string;
  readonly #waiting = new Set<string>();
  readonly #paths = new Set<string>();
  #generation = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #started: Started | undefined;
  #stop: AbortController | undefined;
  #onStart: () => void = () => {};

  /**
   * `toRepositoryPath` names a file the way the loop's snapshot does (relative, forward slashes), so
   * the files checked early can be compared with the files the run settles on.
   */
  constructor(
    root: string,
    gates: GateRunner,
    toRepositoryPath: (file: string) => string,
    quietMs: number = SPECULATION_QUIET_MS,
  ) {
    this.#root = root;
    this.#gates = gates;
    this.#toRepositoryPath = toRepositoryPath;
    this.#quietMs = quietMs;
  }

  /**
   * Called once when an early run starts, so the run's timing can say so.
   */
  onStart(callback: () => void): void {
    this.#onStart = callback;
  }

  /**
   * Reads one line of the agent's stream. A line is data from a process: it is parsed and checked,
   * never trusted, and one that is not the expected shape changes nothing.
   */
  feed(raw: string): void {
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return;
    }
    const content = ownField(ownField(value, "message"), "content");
    if (!Array.isArray(content)) return;
    const type = ownField(value, "type");
    if (type === "assistant") this.#toolUses(content);
    else if (type === "user") this.#toolResults(content);
  }

  /**
   * The early result for the files the run settled on, or null when it cannot be trusted: nothing
   * was started, something may have changed a file since, or the files differ.
   */
  take(files: readonly TouchedFile[]): Promise<GateResult[]> | null {
    clearTimeout(this.#timer);
    const started = this.#started;
    if (started === undefined || started.failed) return null;
    if (started.generation !== this.#generation) return null;
    if (this.#waiting.size > 0) return null;
    const final = files.filter((file) => file.change !== "deleted").map((file) => file.path).sort();
    const same = final.length === started.paths.length &&
      final.every((path, index) => path === started.paths[index]);
    return same ? started.results : null;
  }

  /**
   * Stops waiting to start; a run already started finishes by itself.
   */
  cancel(): void {
    clearTimeout(this.#timer);
    this.#generation++;
    this.#stop?.abort();
    this.#stop = undefined;
  }

  #toolUses(content: readonly unknown[]): void {
    for (const block of content) {
      if (ownField(block, "type") !== "tool_use") continue;
      const name = ownField(block, "name");
      if (typeof name !== "string") continue;
      const field = Object.hasOwn(EDIT_TOOLS, name) ? EDIT_TOOLS[name] : undefined;
      if (field === undefined) {
        // Anything that is not a read can change a file (a shell command that formats, say).
        if (!READ_ONLY_TOOLS.has(name)) this.#changed();
        continue;
      }
      const file = ownField(ownField(block, "input"), field);
      const id = ownField(block, "id");
      this.#changed();
      if (typeof file === "string") this.#paths.add(this.#toRepositoryPath(file));
      if (typeof id === "string") this.#waiting.add(id);
    }
  }

  #toolResults(content: readonly unknown[]): void {
    let answered = false;
    for (const block of content) {
      const id = ownField(block, "tool_use_id");
      if (ownField(block, "type") === "tool_result" && typeof id === "string") {
        answered = this.#waiting.delete(id) || answered;
      }
    }
    if (answered && this.#waiting.size === 0) this.#armQuiet();
  }

  /**
   * Something may have changed a file: whatever started before is out of date, and a timer that was
   * about to start is canceled.
   */
  #changed(): void {
    this.#generation++;
    clearTimeout(this.#timer);
    // A run already going checks files that are about to change: stop its processes now, so they do
    // not slow the run that will replace it.
    this.#stop?.abort();
    this.#stop = undefined;
  }

  #armQuiet(): void {
    clearTimeout(this.#timer);
    const generation = this.#generation;
    this.#timer = setTimeout(() => this.#start(generation), this.#quietMs);
    Deno.unrefTimer(this.#timer);
  }

  #start(generation: number): void {
    if (generation !== this.#generation || this.#paths.size === 0) return;
    const paths = [...this.#paths].sort();
    const files: TouchedFile[] = paths.map((path) => ({ path, change: "modified" }));
    this.#onStart();
    const stop = new AbortController();
    this.#stop = stop;
    const started: Started = {
      generation,
      paths,
      results: this.#gates(this.#root, files, stop.signal),
      failed: false,
    };
    // A run that failed to run is never taken: the checks run again, and say what went wrong. A run
    // that was stopped on purpose (a later edit) is not a failure and says nothing.
    started.results.catch((error: unknown) => {
      started.failed = true;
      if (!stop.signal.aborted) loggedFallback(error, undefined, "process");
    });
    this.#started = started;
  }
}
