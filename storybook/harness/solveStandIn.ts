/**
 * @module
 * The harness's stand-in for the core working a note out with Solve (ADR-0157, ADR-0160, #1502):
 * where the other fakes answer from a table, this one runs the real Solve Engine. It is the
 * core's own pool (`SolvePool`) over a worker that runs the real Solve worker's messages, so a
 * note's work-out happens off the page's thread, as ADR-0017 has it. A note whose text changed is
 * sent the way the board view sends one being typed (`typing`), a text a newer one overtook is
 * dropped by the pool and never shown (ADR-0160), and each answer that remains is handed on to
 * be pushed to the scene and the editor, as the core pushes `board.results`. The editor already
 * sends its typing about every 50 ms (`SEND_MS` in `sessionSender.ts`), so each change that
 * reaches the fake board is one a Solve worker would be sent.
 *
 * A story opts in with `solve` on the harness, and a story without it has no worker and no
 * answers, so it stays as deterministic as it was. A failure of the engine or its worker is
 * caught here and handed to the page's watchdog, never left unhandled (ADR-0319).
 *
 * ```mermaid
 * flowchart LR
 *   TYPING["The editor's typing, every 50 ms"] --> BOARD["Fake board: the note's text"]
 *   BOARD --> SINK["solvingSink: a note's text changed"]
 *   SINK --> POOL["SolvePool: newest text wins"]
 *   POOL --> WORKER["Solve worker: the real engine"]
 *   WORKER -->|"lines and Total"| POOL
 *   POOL -->|"not overtaken"| ANSWER["answer hook: scene.setResults"]
 *   ANSWER --> EDITOR["Editor's LiveResults, the card, the Total strip"]
 * ```
 */
import { type NoteLine, type SolveChannel, SolvePool } from "@notorious/solve-engine";
import { blockDefinition } from "@notorious/model/blocks";
import { type NotoriousError, toNotoriousError } from "@notorious/validation/errors";
import type { SceneSink } from "./fakeBoard/fakeBoardTypes.ts";

/**
 * A note's worked out lines and its Total, as the core pushes them to the page.
 */
export interface SolveAnswer {
  readonly note: string;
  readonly lines: readonly NoteLine[];
  readonly total?: string;
}

/**
 * What the stand-in hands on: each answer that was not overtaken, and each failure.
 */
export interface SolveHooks {
  /**
   * Called with the answer for the newest text of a note, as `board.results` is pushed.
   */
  readonly answer: (answer: SolveAnswer) => void;
  /**
   * Called with the typed error of a work-out that failed: a worker that stopped, a reply that
   * could not be read, a text the worker refused. The page's `reportError` in a story.
   */
  readonly report: (error: NotoriousError) => void;
}

/**
 * What the stand-in has done so far, which the performance probe and the stories read.
 */
export interface SolveCounts {
  /**
   * Notes sent to Solve.
   */
  readonly sent: number;
  /**
   * Answers handed on: the newest text of a note, worked out.
   */
  readonly answers: number;
  /**
   * Answers dropped because a newer text of the note overtook them (ADR-0160).
   */
  readonly overtaken: number;
  /**
   * Work-outs that failed and were reported.
   */
  readonly failures: number;
}

/**
 * The part of a block the stand-in reads: what a patch of the fake board carries.
 */
export interface SolvedBlock {
  readonly id: string;
  readonly kind: string;
  readonly text: string;
}

/**
 * The stand-in for the core working notes out.
 */
export class SolveStandIn {
  readonly #pool: SolvePool;
  readonly #hooks: SolveHooks;
  /**
   * The text of each note last sent to Solve, or the text the board opened with: a note is sent
   * again only when its text differs.
   */
  readonly #texts = new Map<string, string>();
  readonly #working = new Set<Promise<void>>();
  #sent = 0;
  #answers = 0;
  #overtaken = 0;
  #failures = 0;
  #closed = false;

  /**
   * A stand-in over the workers `spawn` starts, on first use (one worker, as a story needs no
   * more).
   */
  constructor(spawn: () => Promise<SolveChannel>, hooks: SolveHooks) {
    this.#pool = new SolvePool(spawn, 1);
    this.#hooks = hooks;
  }

  /**
   * Takes the texts the board opened with, which are not worked out: the board's static results
   * answer for them, as the snapshot's do.
   */
  seed(blocks: Iterable<SolvedBlock>): void {
    for (const block of blocks) {
      if (isSolved(block)) this.#texts.set(block.id, block.text);
    }
  }

  /**
   * A block as a patch carries it: a note or sticky whose text differs from the last one seen is
   * sent to Solve to be worked out, as the typing it is. Anything else is left alone.
   */
  changed(block: SolvedBlock): void {
    if (this.#closed || !isSolved(block)) return;
    if (this.#texts.get(block.id) === block.text) return;
    this.#texts.set(block.id, block.text);
    this.#sent++;
    const work = this.#workOut(block.id, block.text).finally(() => this.#working.delete(work));
    this.#working.add(work);
  }

  /**
   * A block the board no longer holds: its text is forgotten, so a block added again with the
   * same id is worked out.
   */
  forget(id: string): void {
    this.#texts.delete(id);
  }

  /**
   * Works one text out and hands on the answer, or reports why it failed. Never rejects.
   */
  async #workOut(note: string, text: string): Promise<void> {
    try {
      const worked = await this.#pool.work(note, text, "typing");
      if (this.#closed) return;
      if (worked === null) {
        this.#overtaken++;
        return;
      }
      this.#answers++;
      this.#hooks.answer({
        note,
        lines: worked.lines,
        ...(worked.total === undefined ? {} : { total: worked.total }),
      });
    } catch (error) {
      this.#failures++;
      if (!this.#closed) this.#hooks.report(toNotoriousError(error, "solve-worker"));
    }
  }

  /**
   * What the stand-in has done so far.
   */
  get counts(): SolveCounts {
    return {
      sent: this.#sent,
      answers: this.#answers,
      overtaken: this.#overtaken,
      failures: this.#failures,
    };
  }

  /**
   * Resolves once every note sent so far has been answered, dropped or reported.
   */
  async settled(): Promise<void> {
    while (this.#working.size > 0) await Promise.all([...this.#working]);
  }

  /**
   * Stops the workers. Answers that arrive afterwards are not handed on.
   */
  async close(): Promise<void> {
    this.#closed = true;
    await this.#pool.close();
  }
}

/**
 * Whether Solve works a block's kind out: a note or a sticky, as the board view decides.
 */
function isSolved(block: SolvedBlock): boolean {
  return blockDefinition(block.kind)?.solve === true && typeof block.text === "string";
}

/**
 * The fake board's sink with the stand-in listening to it: after each patch is applied, the notes
 * it carries are offered to `standIn`, and the blocks it removes are forgotten.
 */
export function solvingSink(sink: SceneSink, standIn: SolveStandIn): SceneSink {
  return {
    ...sink,
    apply: (patch) => {
      sink.apply(patch);
      for (const block of patch.blocks) standIn.changed(block);
      for (const id of patch.removed) standIn.forget(id);
    },
  };
}

/**
 * The counts of a story that has no stand-in: nothing sent, answered or reported.
 */
export const NO_SOLVING: SolveCounts = Object.freeze({
  sent: 0,
  answers: 0,
  overtaken: 0,
  failures: 0,
});
