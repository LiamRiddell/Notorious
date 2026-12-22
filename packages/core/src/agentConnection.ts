/**
 * @module
 * The transport an agent's connection to a board is given (`AppCore.connectAgent`). It stands
 * between the agent and the collaboration server:
 *
 * - an edit to a board that can't be written is refused here, by name, and never sent on;
 * - an agent's edit marks its board as being worked on, for its card on the home;
 * - whatever `grants` or `link` the agent sent are stripped (`withoutGrants`), and a run that
 *   points carries only what the core reaches for it (agentReach.ts), in order;
 * - closing, from either end, lets the board and the vault go once.
 *
 * ```mermaid
 * flowchart LR
 *   AGENT["the agent"] --> EDIT{"an edit of a board that can't be written?"}
 *   EDIT -->|"yes"| REFUSED["refused here"]
 *   EDIT -->|"no"| STRIP["grants and link stripped"]
 *   STRIP --> REACH["the core's reach, in order"]
 *   REACH --> SERVER["the collaboration server"]
 * ```
 */
import { refusal, type Transport } from "@notorious/protocol";
import { ownField } from "@notorious/validation";
import { agentEdit } from "./agentEdits.ts";
import { agentForward, type AgentReach, reachLimitRefusal } from "./agentReach.ts";
import { withoutGrants } from "./pointerGrants.ts";

/**
 * What the agent's transport takes from the core.
 */
export interface AgentConnectionParts {
  readonly reach: AgentReach;
  /**
   * The refusal an edit of `board` gets because the board can't be written, or null.
   */
  readonly refusal: (board: string, message: unknown) => unknown;
  /**
   * Marks `board` as being worked on by an agent.
   */
  readonly worked: (board: string) => void;
  /**
   * Lets the board and the vault go; called once whichever end closes.
   */
  readonly leave: () => void;
}

/**
 * The id a message asks to be answered under, or null when it holds none.
 */
function runId(message: unknown): number | null {
  const id = ownField(message, "id");
  return typeof id === "number" && Number.isSafeInteger(id) ? id : null;
}

/**
 * The agent's transport over `transport`, the server's end of its connection.
 */
export function agentTransport(transport: Transport, parts: AgentConnectionParts): Transport {
  const handlers: ((message: unknown) => void)[] = [];
  const forward = agentForward(transport, parts.reach);
  return {
    send: (message: unknown) => {
      const edited = agentEdit(message);
      if (edited !== null) {
        // Answered here, as the server would, so the agent's request is not left waiting.
        const answer = parts.refusal(edited, message);
        if (answer !== null) {
          for (const handler of handlers) handler(answer);
          return;
        }
        const over = reachLimitRefusal(message);
        if (over !== null) {
          // The words say the limit and what to do; the server's one refusal would say neither.
          for (const handler of handlers) handler(refusal(runId(message), "too_large", over));
          return;
        }
        parts.worked(edited);
      }
      forward(withoutGrants(message));
    },
    onMessage: (handler) => {
      handlers.push(handler);
      transport.onMessage(handler);
    },
    onClose: (handler) =>
      transport.onClose(() => {
        parts.leave();
        handler();
      }),
    close: () => {
      parts.leave();
      transport.close();
    },
  };
}
