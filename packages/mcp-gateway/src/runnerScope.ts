import type { WriteTicket } from "./heldWrites.ts";

/**
 * What the agent's scope lets the core see of a call, for the commands whose scope the core has to
 * apply itself (`vault.content.add`, #1677): the command groups it may use (null for every group)
 * and the boards it may use. It also names who the call is for (ADR-0505): the name the agent's own
 * connections write under and the thread they work in, as the session holds them, so the core
 * writes the agent's change as the agent. They come from the session, never from the call's input.
 */
export interface RunnerScope {
  readonly groups: readonly string[] | null;
  readonly boards: "all" | readonly string[];
  readonly name: string;
  readonly thread: string;
  /**
   * The call as the session holds it while the core makes it (`heldWrites.ts`): whether it may
   * still land, what landed, and the agent's own connection to the board.
   */
  readonly ticket: WriteTicket;
}

/**
 * What a session's calls tell the core of who they are for and what they reach (ADR-0505): the
 * groups and boards its scope names, the name and thread the session writes under, and the ticket
 * that holds the call, ended once `run` is over however it ends.
 */
export async function withRunnerScope<T>(
  session: {
    readonly name: string;
    readonly thread: string;
    readonly scope: {
      readonly groups?: readonly string[] | null;
      readonly boards: RunnerScope["boards"];
    };
    beginWrite(): { readonly ticket: WriteTicket; readonly end: () => void };
  },
  run: (scope: RunnerScope) => Promise<T>,
): Promise<T> {
  const { ticket, end } = session.beginWrite();
  const { name, thread, scope } = session;
  try {
    return await run({ groups: scope.groups ?? null, boards: scope.boards, name, thread, ticket });
  } finally {
    end();
  }
}
