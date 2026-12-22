/**
 * @module
 * The one change a small edit ended with, kept until the board takes it or the person has the
 * text back (#1325, #1327). A connector label and an image's alt text are each sent as one
 * command when their edit ends, not as the typing happens (sessionSender.ts does that for
 * blocks), so the text lives here until the board answers:
 *
 * - **Taken**: done, and once it waited, "Saved" says so.
 * - **Unreachable** (the core stopped, restarting or not answering): nothing is lost. "Not saved
 *   yet" says so once, with Copy text, and the change is sent again every RETRY_MS and at once
 *   when the board is heard from again (`retryNow`), however long it takes, also after the board
 *   closed.
 * - **Refused** (a lock, a line or image gone, a read-only board): the board's words are said
 *   with Copy text, so the person has their text back.
 * - **Taken back** (`take`): the person opened the same text again, so the editor holds it and
 *   this change stops, whatever the board answers.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Sending
 *   Sending --> Done: taken
 *   Sending --> Waiting: unreachable ("Not saved yet", Copy text)
 *   Waiting --> Sending: RETRY_MS, or the board heard from again
 *   Sending --> Done: refused (the board's words, Copy text)
 *   Waiting --> Done: taken back by a new edit
 *   Sending --> Done: taken back by a new edit
 * ```
 */
import { type BoardMessage, failure } from "../boardMessage.ts";
import type { CommandCall } from "../edits.ts";
import type { EditAction } from "./editController/editTypes.ts";
import { RETRY_MS, type RunOutcome, UNREACHABLE } from "./sessionSender.ts";

/**
 * A refusal the board made: its stable code and its English sentence.
 */
export interface Refusal {
  readonly code: string;
  readonly message: string;
}

/**
 * What a kept change needs from the board.
 */
export interface KeptSendHost {
  /**
   * Runs the commands as one change and answers what the board said, without showing it; a run
   * that never reached the board answers UNREACHABLE.
   */
  run(calls: readonly CommandCall[]): Promise<RunOutcome>;
  later(callback: () => void, ms: number): () => void;
  say(message: BoardMessage, action?: EditAction): void;
  /**
   * Copies text to the clipboard, for text offered back.
   */
  copy(text: string): void;
  /**
   * The words for a refusal in the language shown.
   */
  refusal(outcome: Refusal): string;
}

/**
 * What a kept change says, in the words of what it holds (a label, alt text).
 */
export interface KeptSendWords {
  /**
   * The board could not be reached: the text is kept and sent when it answers.
   */
  readonly waiting: string;
  /**
   * The text reached the board after it waited.
   */
  readonly saved: string;
  /**
   * The board refused the change, for `reason`, the refusal's words.
   */
  refused(reason: string): string;
  /**
   * The label of the action that copies the text.
   */
  readonly copy: string;
}

/**
 * One change kept until the board takes it, refuses it, or a new edit takes its text back.
 */
export class KeptSend {
  /**
   * The text the change sets, offered back to copy.
   */
  readonly text: string;
  /**
   * Resolves once the change is over: true when the board took it, false when it was refused or
   * taken back.
   */
  readonly done: Promise<boolean>;
  readonly #host: KeptSendHost;
  readonly #calls: readonly CommandCall[];
  readonly #words: KeptSendWords;
  readonly #resolve: (saved: boolean) => void;
  #inFlight = false;
  #unreachable = false;
  #over = false;
  #cancel: (() => void) | null = null;

  /**
   * Sends `calls`, which set `text`, at once.
   */
  constructor(
    host: KeptSendHost,
    calls: readonly CommandCall[],
    text: string,
    words: KeptSendWords,
  ) {
    this.#host = host;
    this.#calls = calls;
    this.text = text;
    this.#words = words;
    const { promise, resolve } = Promise.withResolvers<boolean>();
    this.done = promise;
    this.#resolve = resolve;
    this.#send();
  }

  /**
   * Whether the change is still waiting for the board, sent or to be sent again.
   */
  get waiting(): boolean {
    return !this.#over;
  }

  /**
   * The board was heard from, so it can be reached: a change waiting to be sent again goes now.
   */
  retryNow(): void {
    if (this.#over || this.#inFlight || !this.#unreachable) return;
    this.#cancel?.();
    this.#send();
  }

  /**
   * A new edit opened the same text: it holds the text now, so this change stops and says
   * nothing more, whatever the board answers. Answers the text, or null when it is over.
   */
  take(): string | null {
    if (this.#over) return null;
    this.#cancel?.();
    this.#cancel = null;
    this.#finish(false);
    return this.text;
  }

  #send(): void {
    this.#cancel = null;
    if (this.#over) return;
    this.#inFlight = true;
    this.#host.run(this.#calls).then(
      (outcome) => this.#answered(outcome),
      // A run that threw never reached the board, as an unreachable answer says.
      (error: unknown) =>
        this.#answered({
          ok: false,
          code: UNREACHABLE,
          message: error instanceof Error ? error.message : String(error),
        }),
    );
  }

  /**
   * The board answered, or could not be reached.
   */
  #answered(outcome: RunOutcome): void {
    this.#inFlight = false;
    // Taken back meanwhile: the new edit has the text and says what it needs to.
    if (this.#over) return;
    if (outcome.ok) {
      if (this.#unreachable) this.#host.say(this.#words.saved);
      this.#finish(true);
      return;
    }
    if (outcome.code === UNREACHABLE) {
      this.#lost();
      return;
    }
    this.#host.say(failure(this.#words.refused(this.#host.refusal(outcome))), this.#copyAction());
    this.#finish(false);
  }

  /**
   * The board could not be reached: "Not saved yet" the first time, and another try after
   * RETRY_MS, for as long as it takes.
   */
  #lost(): void {
    if (!this.#unreachable) this.#host.say(this.#words.waiting, this.#copyAction());
    this.#unreachable = true;
    this.#cancel = this.#host.later(() => this.#send(), RETRY_MS);
  }

  /**
   * Copy text, for text there is to copy.
   */
  #copyAction(): EditAction | undefined {
    if (this.text.trim() === "") return undefined;
    return { label: this.#words.copy, run: () => this.#host.copy(this.text) };
  }

  #finish(saved: boolean): void {
    this.#over = true;
    this.#resolve(saved);
  }
}

/**
 * The kept changes of one kind of edit, by what they set (a label of a line, an image's alt
 * text), so a new edit of the same thing takes its text back and the board's answer retries all.
 */
export class KeptSends {
  readonly #sends = new Map<string, KeptSend>();

  /**
   * Keeps `send` as the change to `key`, until it is over; one still waiting for the same key
   * stops, since `send` holds the newer text.
   */
  keep(key: string, send: KeptSend): void {
    // A change to the same thing still waiting is older than this one, which replaces it.
    this.#sends.get(key)?.take();
    this.#sends.set(key, send);
    void send.done.then(() => {
      if (this.#sends.get(key) === send) this.#sends.delete(key);
    });
  }

  /**
   * The text of the change to `key` still waiting, taken back from it, or null for none.
   */
  take(key: string): string | null {
    const send = this.#sends.get(key);
    if (send === undefined) return null;
    this.#sends.delete(key);
    return send.take();
  }

  /**
   * The board was heard from: every change waiting to be sent again goes now.
   */
  retryNow(): void {
    for (const send of this.#sends.values()) send.retryNow();
  }

  /**
   * Resolves once every kept change is over.
   */
  async settled(): Promise<void> {
    await Promise.all([...this.#sends.values()].map((send) => send.done));
  }
}
