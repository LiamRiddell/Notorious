/**
 * @module
 * Reads what `deno bundle --watch` prints, line by line, and says what the build is doing: it
 * started again (`building`), it wrote its bundle (`ok`), or it printed an error (`error`, with the
 * error's own lines, kept short). The watcher combines the scripts' readings into one status.
 */
import { MAX_ERROR_CHARACTERS, plainMessage } from "./events.ts";

/**
 * What one build is doing.
 */
export interface BuildReading {
  readonly state: "building" | "ok" | "error";
  readonly message: string;
}

/**
 * The most lines of an error kept: enough to show where, never a flood.
 */
export const MAX_ERROR_LINES = 24;

/**
 * Follows one `deno bundle --watch` process's output.
 */
export class BuildOutput {
  #lines: string[] = [];
  #failing = false;

  /**
   * Takes one line of output and answers the new reading when the line changes it, or null.
   */
  push(rawLine: string): BuildReading | null {
    const line = plainMessage(rawLine.replace(/\r$/, ""));
    if (/^Watcher (Restarting|Bundle started)/.test(line)) {
      this.#lines = [];
      this.#failing = false;
      return { state: "building", message: "" };
    }
    if (/^Bundled \d+ modules?/.test(line)) {
      this.#failing = false;
      return { state: "ok", message: "" };
    }
    if (/^error:/i.test(line)) {
      this.#failing = true;
      this.#lines = [line];
      return this.#reading();
    }
    if (this.#failing && line !== "" && this.#lines.length < MAX_ERROR_LINES) {
      this.#lines.push(line);
      return this.#reading();
    }
    return null;
  }

  #reading(): BuildReading {
    return { state: "error", message: this.#lines.join("\n").slice(0, MAX_ERROR_CHARACTERS) };
  }
}

/**
 * Combines the readings of several builds into one: an error in any is an error, else building
 * when any is building, else ok.
 */
export function combineReadings(readings: readonly BuildReading[]): BuildReading {
  const failed = readings.find((reading) => reading.state === "error");
  if (failed !== undefined) return failed;
  if (readings.some((reading) => reading.state === "building")) {
    return { state: "building", message: "" };
  }
  return { state: "ok", message: "" };
}
