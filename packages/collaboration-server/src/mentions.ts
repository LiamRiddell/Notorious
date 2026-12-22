/**
 * @module
 * Agent mentions (#208, ADR-0192 addendum): a comment or a reply that mentions an agent by name
 * is told to the connections that agent has, so it hears of the mention as it happens and does not
 * have to read the board's comments again to find it.
 *
 * ```mermaid
 * flowchart LR
 *   EDIT["A comment or a reply edit"] --> FIND["mentionsIn: one entry per agent named"]
 *   FIND --> QUEUE["Held until the batch goes out"]
 *   QUEUE --> SEND["`mentioned` to each connection of that agent<br/>other than the writer's own"]
 * ```
 *
 * Only a thread started and a reply posted tell anyone: an edit that adds a mention to an old
 * message, a person named, and the writer naming themself send nothing. An agent that was not
 * connected finds the message with `board.comment.list`'s `mentioning` filter.
 */
import type { BoardOperation, MentionedMessage } from "@notorious/protocol";

/**
 * The most mentions one batch of changes holds for delivery; the rest are left for the agent to
 * find with `board.comment.list`, so a flood of comments never grows without bound.
 */
export const MAX_PENDING_MENTIONS = 1_000;

/**
 * Whether an edit is a comment edit: it starts, rewrites, resolves, reads, moves or removes a
 * thread or a message of one.
 */
export function touchesComments(operation: BoardOperation): boolean {
  return operation.action.startsWith("comment");
}

/**
 * One message to tell one agent of: the message as the server sends it and the name of the agent.
 */
export interface PendingMention {
  readonly agent: string;
  readonly message: MentionedMessage;
}

/**
 * The agents `mentions` name, once each, leaving out people and the writer `author` themself.
 */
function agentsNamed(
  mentions: ReadonlyArray<{ readonly kind: "person" | "agent"; readonly name: string }>,
  author: { readonly kind: "person" | "agent"; readonly name: string },
): Set<string> {
  const agents = new Set<string>();
  for (const mention of mentions) {
    const self = author.kind === "agent" && mention.name === author.name;
    if (mention.kind === "agent" && !self) agents.add(mention.name);
  }
  return agents;
}

/**
 * The message that tells `agent` of what `to` holds, written by `author`.
 */
function pendingFor(
  agent: string,
  author: { readonly kind: "person" | "agent"; readonly name: string },
  to: { board: string; thread: string; message: string; text: string; at: number },
): PendingMention {
  const from = { kind: author.kind, name: author.name };
  return { agent, message: { type: "mentioned", ...to, author: from } };
}

/**
 * The agents the comment and reply edits in `operations` mention, as messages to send: one per
 * agent named in a message, in the order the edits come, not the writer `author` and at most once
 * for each agent in each message, and no more than `room` of them. `at` is the time the server
 * stamped.
 */
export function mentionsIn(
  operations: readonly BoardOperation[],
  board: string,
  author: { readonly kind: "person" | "agent"; readonly name: string },
  at: number,
  room: number = MAX_PENDING_MENTIONS,
): PendingMention[] {
  const found: PendingMention[] = [];
  for (const operation of operations) {
    if (operation.action !== "comment" && operation.action !== "commentReply") continue;
    const { id, message } = operation;
    const agents = agentsNamed(message.mentions, author);
    for (const agent of agents) {
      if (found.length >= room) return found;
      const to = { board, thread: id, message: message.id, text: message.text, at };
      found.push(pendingFor(agent, author, to));
    }
  }
  return found;
}
