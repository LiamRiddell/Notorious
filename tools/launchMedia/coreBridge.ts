/**
 * @module
 * Talks to the running app's core the way its own page does: through the page's bound function
 * `window.bindings.notoriousRequest`, which the development server's page defines. Board changes
 * go through the registered commands (`command.run` and `board.run`), the same commands a person's
 * gestures and an agent's tools run, so a demo board is made by the app itself and nothing is
 * painted by hand. A refused request throws an `IOError` naming the method and the core's code.
 *
 * ```mermaid
 * flowchart LR
 *   Script["launch media script"] --> Evaluate["page.evaluate"]
 *   Evaluate --> Bound["window.bindings.notoriousRequest"]
 *   Bound --> Core["the core: command.run, board.run, app.state"]
 * ```
 */
import { boolean, fieldsOf, optional, read, text, unknownValue } from "@notorious/validation";
import { IOError } from "@notorious/validation/errors";
import type { BoardCall } from "./demoBoard.ts";
import type { MediaPage } from "./playwrightLoader.ts";

/**
 * What the core answers to every request: whether it worked, its value or its refusal.
 */
const REPLY = fieldsOf({
  ok: boolean(),
  value: optional(unknownValue()),
  error: optional(fieldsOf({ code: text({ max: 100 }), message: text({ max: 2_000 }) })),
});

/**
 * One connection to the core through one page.
 */
export class CoreBridge {
  readonly #page: MediaPage;
  #next = 0;

  /**
   * Uses `page`, which must have loaded the development server's page.
   */
  constructor(page: MediaPage) {
    this.#page = page;
  }

  /**
   * Sends one request and answers its value, or throws an `IOError` when the core refused.
   */
  async request(method: string, params: Readonly<Record<string, unknown>>): Promise<unknown> {
    this.#next += 1;
    const message = { type: "request", id: this.#next, method, params };
    const reply = read(
      REPLY,
      await this.#page.evaluate<unknown>(
        `window.bindings.notoriousRequest(${JSON.stringify(message)})`,
      ),
      method,
    );
    if (!reply.ok) {
      throw new IOError({
        message: `the core refused ${method}: ${reply.error?.code ?? "no code"} ${
          reply.error?.message ?? ""
        }`,
      });
    }
    return reply.value;
  }

  /**
   * Runs the registered command `command` with `input` and answers what it answers.
   */
  run(command: string, input: Readonly<Record<string, unknown>>): Promise<unknown> {
    return this.request("command.run", { command, input });
  }

  /**
   * Runs `calls` on `board` as one change.
   */
  boardRun(board: string, calls: readonly BoardCall[]): Promise<unknown> {
    return this.request("board.run", { board, commands: calls, note: null });
  }
}

/**
 * Waits until `attempt` answers something other than null, looking again every `everyMs`, and
 * throws an `IOError` naming `what` when `timeoutMs` passes first.
 */
export async function waitUntil<Value>(
  what: string,
  attempt: () => Promise<Value | null>,
  timeoutMs: number = 30_000,
  everyMs: number = 250,
): Promise<Value> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const found = await attempt();
    if (found !== null) return found;
    await new Promise<void>((resolve) => setTimeout(resolve, everyMs));
  }
  throw new IOError({ message: `timed out waiting for ${what}` });
}
