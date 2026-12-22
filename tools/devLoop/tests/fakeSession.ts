/**
 * @module
 * A stand-in warm session for tests: a script decides what each turn prints, and the session keeps
 * what was sent to it and how often it was ended.
 */
import { type SessionProcess } from "../warmSession.ts";

/**
 * A stand-in session. `script` decides what each turn prints: lines, then either a result, a death
 * (the stream ends with no result) or a hang until killed.
 */
export class FakeSession implements SessionProcess {
  readonly received: string[] = [];
  killed = 0;
  readonly #lines: Array<string | null> = [];
  #waiting: ((line: string | null) => void) | undefined;
  #over = false;
  #ended: () => void = () => {};
  readonly ended: Promise<void> = new Promise((done) => this.#ended = done);

  constructor(readonly script: (turn: number, session: FakeSession) => void) {}

  say(line: string | null): void {
    const waiting = this.#waiting;
    if (waiting !== undefined) {
      this.#waiting = undefined;
      waiting(line);
    } else this.#lines.push(line);
    if (line === null) this.#ended();
  }

  send(line: string): Promise<void> {
    this.received.push(line);
    queueMicrotask(() => this.script(this.received.length, this));
    return Promise.resolve();
  }

  nextLine(): Promise<string | null> {
    const next = this.#lines.shift();
    if (next !== undefined) return Promise.resolve(next);
    return new Promise((done) => this.#waiting = done);
  }

  kill(): void {
    // Like a real process: ending one that has ended already does nothing.
    if (this.#over) return;
    this.#over = true;
    this.killed++;
    this.say(null);
  }
}
