/**
 * @module
 * The Core API's topics (docs/architecture/core.md, The Core API): what a client can subscribe
 * to. A topic is a kind, and for most kinds an id after a slash: `board/<board id>`. Every
 * kind is declared here, including those whose service does not exist yet; the core refuses a
 * topic it does not serve yet with `not_served`, so a client learns the name is right.
 *
 * ```mermaid
 * flowchart LR
 *   TOPIC["board/01JB8Q..."] --> PARSE["parseTopic"]
 *   PARSE -->|"known kind, id in its form"| PARSED["{ kind: board, id }"]
 *   PARSE -->|"anything else"| NULL["null: unknown_topic"]
 * ```
 */
import { BOARD_ID_PATTERN, THREAD_ID_PATTERN } from "./collaboration.ts";
import { REPLAY_SESSION_PATTERN } from "./replay.ts";
import { RUN_ID_PATTERN } from "./runProgress.ts";

export { THREAD_ID_PATTERN };

/**
 * Every kind of topic, with the form of its id, or null for a kind without one.
 */
export const TOPIC_KINDS = Object.freeze(
  {
    app: { id: null, description: "Known vaults, settings and the agent address" },
    agents: { id: null, description: "Agent sessions, what each is on, approvals waiting" },
    vault: {
      id: BOARD_ID_PATTERN,
      description: "A vault's tree, board summaries and recently deleted",
    },
    board: {
      id: BOARD_ID_PATTERN,
      description: "A board's blocks, connectors, locks, presence and Solve results",
    },
    connections: {
      id: BOARD_ID_PATTERN,
      description: "A board's connector events: added, reconnected, removed, restyled, refused",
    },
    activity: { id: BOARD_ID_PATTERN, description: "A vault's recent changes, joins and messages" },
    thread: { id: THREAD_ID_PATTERN, description: "A thread's request and messages" },
    replay: { id: REPLAY_SESSION_PATTERN, description: "A board as it was at a playhead" },
    run: {
      id: RUN_ID_PATTERN,
      description: "One run of the built-in agent: its words and steps as they happen",
    },
  } as const,
);

/**
 * One kind of topic.
 */
export type TopicKind = keyof typeof TOPIC_KINDS;

/**
 * The topic kinds, in the order they are listed.
 */
export const TOPIC_KIND_NAMES: readonly TopicKind[] = Object.freeze(
  Object.keys(TOPIC_KINDS).filter(isTopicKind),
);

/**
 * The longest topic: a kind, a slash and a 64-character id.
 */
export const MAX_TOPIC = 80;

/**
 * A topic read into its kind and id.
 */
export interface ParsedTopic {
  readonly kind: TopicKind;
  /**
   * The id after the slash, or null for a kind without one.
   */
  readonly id: string | null;
}

/**
 * True when `name` is one of the topic kinds, looked up as an own field so `__proto__` and
 * `toString` find nothing.
 */
function isTopicKind(name: string): name is TopicKind {
  return Object.hasOwn(TOPIC_KINDS, name);
}

/**
 * Reads a topic, or answers null when it is not one: an unknown kind, a missing or extra id,
 * or an id not in its kind's form.
 */
export function parseTopic(value: unknown): ParsedTopic | null {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_TOPIC) return null;
  const slash = value.indexOf("/");
  const kind = slash < 0 ? value : value.slice(0, slash);
  if (!isTopicKind(kind)) return null;
  const pattern = TOPIC_KINDS[kind].id;
  if (pattern === null) return slash < 0 ? { kind, id: null } : null;
  if (slash < 0) return null;
  const id = value.slice(slash + 1);
  return pattern.test(id) ? { kind, id } : null;
}

/**
 * Writes a topic from its kind and id.
 */
export function topicName(topic: ParsedTopic): string {
  return topic.id === null ? topic.kind : `${topic.kind}/${topic.id}`;
}

/**
 * One regular expression every topic matches, for the JSON Schema.
 */
export function topicPattern(): string {
  const strip = (pattern: RegExp) => pattern.source.replace(/^\^/, "").replace(/\$$/, "");
  const forms = TOPIC_KIND_NAMES.map((kind) => {
    const id = TOPIC_KINDS[kind].id;
    return id === null ? kind : `${kind}/${strip(id)}`;
  });
  return `^(?:${forms.join("|")})$`;
}
