/**
 * @module
 * One Code Mode child process, as the loader holds it (ADR-0490): started from a `ChildCommand`
 * with every pipe the loader needs and nothing else, written to a line at a time, read a line at a
 * time with a hard limit on the size of a line, and ended by killing the process, which is the
 * one stop that does not depend on what the process is doing. A process that exits, crashes, runs
 * out of memory, closes its output or sends a line past the limit is told to the loader once,
 * through `onclose`, with why. Nothing it says is trusted: lines are handed on as text, and the
 * loader reads them through a schema.
 *
 * The child holds no permission, so it can start no process of its own: the process killed is the
 * whole tree. A test starts a child that asks for one and shows it is refused.
 */
import { logFailure } from "@notorious/validation/errorReports";
import { UnexpectedError } from "@notorious/validation/errors";
import { type ChildCommand } from "./childCommand.ts";
import { lineOf, LineReader } from "./processLines.ts";

/**
 * How long after a kill the process is checked to be gone.
 */
export const KILL_CHECK_MS = 5_000;

/**
 * The most bytes the loader may hold queued for one child at a time: lines written to its standard
 * input that the child has not yet read. A child busy in a synchronous stretch reads nothing, and a
 * script can have many calls outstanding, each answered with a large reply, so without a bound the
 * answers pile up in the core's memory. Past this the child is ended and the run answered as a child
 * that stopped (a typed error), the same as for a child that sends too much.
 */
export const MAX_QUEUED_BYTES = 64 * 1024 * 1024;

/**
 * Why a child's pipe or process ended, as the loader learns it.
 */
export type ChildEnd =
  | { readonly reason: "exited"; readonly code: number }
  | { readonly reason: "oversized" }
  | { readonly reason: "unreadable" }
  | { readonly reason: "backlogged" }
  | { readonly reason: "killed" };

/**
 * A running child process.
 */
export class ChildProcess {
  readonly #process: Deno.ChildProcess;
  readonly #writer: WritableStreamDefaultWriter<Uint8Array>;
  readonly #lines: LineReader;
  readonly #maxQueuedBytes: number;
  #queued = 0;
  #ended: ChildEnd | null = null;
  #exited = false;

  /**
   * Called with each line the child writes to its output, in order, until it has ended.
   */
  onmessage: ((line: string) => void) | null = null;
  /**
   * Called once, when the child has ended or been ended, with why.
   */
  onclose: ((end: ChildEnd) => void) | null = null;

  private constructor(process: Deno.ChildProcess, maxLineBytes: number, maxQueuedBytes: number) {
    this.#process = process;
    this.#maxQueuedBytes = maxQueuedBytes;
    this.#writer = process.stdin.getWriter();
    this.#lines = new LineReader(maxLineBytes);
    void this.#read(process.stdout);
    void process.status.then(
      (status) => {
        this.#exited = true;
        this.#end({ reason: "exited", code: status.code });
      },
      (error: unknown) => {
        // A process whose status cannot be read has gone; the cause is logged.
        logFailure(error);
        this.#exited = true;
        this.#end({ reason: "unreadable" });
      },
    );
  }

  /**
   * Starts the child. Throws when the program cannot be started (no run permission for it, no
   * such program), which the caller turns into a typed error.
   */
  static start(
    command: ChildCommand,
    maxLineBytes: number,
    maxQueuedBytes: number = MAX_QUEUED_BYTES,
  ): ChildProcess {
    const process = new Deno.Command(command.executable, {
      args: [...command.args],
      clearEnv: true,
      env: { ...command.env },
      stdin: "piped",
      stdout: "piped",
      // Nothing from the child's error output is read: a full pipe must never stop it.
      stderr: "null",
    }).spawn();
    return new ChildProcess(process, maxLineBytes, maxQueuedBytes);
  }

  /**
   * The operating system's id of the process, for a test that checks it is gone.
   */
  get pid(): number {
    return this.#process.pid;
  }

  /**
   * Whether the process has exited.
   */
  get exited(): boolean {
    return this.#exited;
  }

  /**
   * Whether the child has ended or been ended.
   */
  get closed(): boolean {
    return this.#ended !== null;
  }

  /**
   * How many bytes of lines are queued for the child and not yet written to its pipe.
   */
  get queuedBytes(): number {
    return this.#queued;
  }

  /**
   * Sends one message, a JSON text, as a line. A child that has ended is sent nothing. A child that
   * does not read, so that more than `MAX_QUEUED_BYTES` are waiting for it, is ended as backlogged
   * and sent nothing more (security review of the process boundary: no bound on the queue).
   */
  postMessage(text: string): void {
    if (this.#ended !== null) return;
    const bytes = lineOf(text);
    if (this.#queued + bytes.length > this.#maxQueuedBytes) {
      this.#end({ reason: "backlogged" });
      this.kill();
      return;
    }
    this.#queued += bytes.length;
    this.#writer.write(bytes).then(
      () => {
        this.#queued -= bytes.length;
      },
      (error: unknown) => {
        // A pipe the child closed means it is ending; its exit says why, and nothing else is told.
        this.#queued -= bytes.length;
        if (this.#ended === null) {
          logFailure(error);
          this.#end({ reason: "unreadable" });
          this.kill();
        }
      },
    );
  }

  /**
   * Ends the process now, whatever it is doing. Idempotent. The caller hears `killed` unless the
   * child had already ended on its own.
   */
  kill(): void {
    this.#end({ reason: "killed" });
    if (this.#exited) return;
    try {
      // SIGKILL ends the process at once on every system; on Windows it terminates the process.
      this.#process.kill("SIGKILL");
    } catch (error) {
      // A process that is already gone cannot be killed again, and Windows says so as "access is
      // denied"; anything else is a real failure.
      if (
        !(error instanceof Deno.errors.NotFound) && !(error instanceof TypeError) &&
        !(error instanceof Deno.errors.PermissionDenied)
      ) throw error;
    }
    this.#checkGone();
  }

  /**
   * Checks, a little after a kill, that the process is gone, and logs the one that is not.
   */
  #checkGone(): void {
    const check = setTimeout(() => {
      if (this.#exited) return;
      logFailure(
        new UnexpectedError({
          code: "codemode.isolate",
          message: "a killed child process did not exit",
          context: { seconds: KILL_CHECK_MS / 1_000 },
        }),
      );
    }, KILL_CHECK_MS);
    // The check must not keep the app or a test open, and it is not needed once the process went.
    Deno.unrefTimer(check);
    void this.#process.status.then(() => clearTimeout(check), (error: unknown) => {
      clearTimeout(check);
      logFailure(error);
    });
  }

  /**
   * Waits until the process has exited, answering its exit code. Used after a kill.
   */
  async exit(): Promise<number> {
    return (await this.#process.status).code;
  }

  /**
   * Reads the child's output into lines until it ends or a line is past the limit.
   */
  async #read(output: ReadableStream<Uint8Array>): Promise<void> {
    try {
      for await (const chunk of output) {
        if (this.#ended !== null) continue;
        for (const line of this.#lines.push(chunk)) {
          if (this.#ended === null) this.onmessage?.(line);
        }
      }
    } catch (error) {
      // A line past the limit is a child that must end; a pipe that broke is its exit's to tell.
      if (this.#ended === null) {
        logFailure(error);
        this.#end({ reason: "oversized" });
        this.kill();
      }
    }
  }

  /**
   * Tells the loader once that the child has ended, and stops listening for messages.
   */
  #end(end: ChildEnd): void {
    if (this.#ended !== null) return;
    this.#ended = end;
    this.onmessage = null;
    const close = this.onclose;
    this.onclose = null;
    close?.(end);
    this.#writer.close().catch((error: unknown) => {
      // The pipe is closing with the process: a refusal to close it again is not news.
      if (!(error instanceof TypeError) && !(error instanceof Deno.errors.BrokenPipe)) {
        logFailure(error);
      }
    });
  }
}
