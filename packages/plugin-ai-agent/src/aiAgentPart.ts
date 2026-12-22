/**
 * @module
 * The AI agent plugin's part of one open board (ADR-0382, ADR-0536): it registers the board with
 * the chat, so the chat can read the board's blocks, selection and camera for its context chips and
 * reach the board's core for a question (`BoardPartHost.call`, which sends the registered command
 * `app.agent.run` and its Stop), and takes the board back when it closes. The plugin never holds
 * the bridge: each command goes through the board's host.
 *
 * ```mermaid
 * flowchart LR
 *   BOARD["Open board"] --> PART["AiAgentPart"]
 *   PART -->|"registerChatBoard"| CHAT["The chat: context, send, stop"]
 *   CHAT -->|"host.call: command.run"| CORE["Core: app.agent.run, app.agent.run.stop"]
 * ```
 */
import { type BoardPart, type BoardPartHost, BridgeError } from "@notorious/app/plugin";
import type { CoreRoute } from "./chatLive.ts";
import { check, type Schema } from "@notorious/validation";
import { registerChatBoard } from "./chatBoards.ts";

/**
 * The registered commands of `host`'s core, as the chat reads them: each answer read against its
 * schema, and a BridgeError naming the command and field when it does not fit.
 */
export function hostCommands(host: Pick<BoardPartHost, "call" | "follow">): CoreRoute {
  const follow = host.follow;
  return {
    ...(follow === undefined ? {} : { follow: (topic, listener) => follow(topic, listener) }),
    command: async <Answer>(
      command: string,
      input: Readonly<Record<string, unknown>>,
      answer: Schema<Answer>,
    ): Promise<Answer> => {
      const read = check(answer, await host.call("command.run", { command, input }), command);
      if (!read.ok) {
        const { path, message } = read.problem;
        throw new BridgeError(
          `the core answered ${command} with something unreadable: ${path} ${message}`,
        );
      }
      return read.value;
    },
  };
}

/**
 * The plugin's part of one board: its place in the chat's boards until the board closes.
 */
export class AiAgentPart implements BoardPart {
  readonly #leave: () => void;

  constructor(chat: Parameters<typeof registerChatBoard>[0] | null = null) {
    this.#leave = chat === null ? () => {} : registerChatBoard(chat);
  }

  close(): void {
    this.#leave();
  }
}

/**
 * The part of the board `host` draws.
 */
export function aiAgentPart(host: BoardPartHost): AiAgentPart {
  return new AiAgentPart(host);
}
