/**
 * @module
 * What a step of the built-in agent's run is about (agent chat step 9, ADR-0540, docs/features/
 * agent-chat.md sections 5.11 and 14.3). The model runs a tool through the one function `call_tool`,
 * so the step event says only that; this reads the call's own arguments once and tells the page
 * which registered tool it was, the ids of the blocks it names and a short label, so the chat can
 * say "Moved 3 stickies" and point at them. Everything read is input from the model: an id is
 * kept only when it looks like one, a label is cleaned and cut, and a field is read as its own,
 * never through the prototype.
 *
 * ```mermaid
 * flowchart LR
 *   CALL["call_tool: name, arguments"] --> TOOL{"A tool the session offers?"}
 *   TOOL -->|"no"| NONE["nothing is told"]
 *   TOOL -->|"yes"| IDS["ids: id, ids, from, to, parent, frame, and a batch's commands"]
 *   TOOL --> LABEL["label: name, title or query, cut to 40"]
 *   TOOL --> KIND["kind: letters only"]
 *   IDS --> EVENT["run.step.touch"]
 *   LABEL --> EVENT
 *   KIND --> EVENT
 * ```
 */
import { messageText } from "@notorious/protocol";
import { MAX_STEP_IDS } from "@notorious/protocol/runProgress";
import { ownField } from "@notorious/validation";

/**
 * What a step is about, as `run.step.touch` carries it.
 */
export interface StepDetail {
  /**
   * The registered tool the model asked for.
   */
  readonly tool: string;
  /**
   * The tool's title, cut to 80 characters.
   */
  readonly title: string;
  /**
   * The ids the arguments name, at most `MAX_STEP_IDS`, each once, in the order they were named.
   */
  readonly ids: readonly string[];
  /**
   * How many ids the arguments name in all, counted to `MAX_COUNTED`.
   */
  readonly total: number;
  /**
   * A name, title or query the arguments hold, one line cut to 40 characters; empty when none.
   */
  readonly label: string;
  /**
   * The kind of block the arguments add; empty when none or not a plain word.
   */
  readonly kind: string;
}

/**
 * The most ids counted; arguments with more are counted as this many.
 */
export const MAX_COUNTED = 1_000_000;

/**
 * The longest label told, in characters.
 */
export const MAX_LABEL = 40;

/**
 * What an id looks like: letters, digits, dashes and underscores, as the board's own ids are.
 */
const PLAIN_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * A block kind as a word: letters only.
 */
const PLAIN_KIND = /^[A-Za-z]{1,24}$/;

/**
 * The argument fields that name one block, in the order they are read.
 */
const SINGLE_FIELDS = ["id", "from", "to", "parent", "frame", "target"] as const;

/**
 * The argument fields that hold one name to show, in the order they are tried.
 */
const LABEL_FIELDS = ["name", "title", "query"] as const;

/**
 * Whether `value` is an object whose fields can be read as its own.
 */
function isRecord(value: unknown): value is object {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The most commands of a batch whose arguments are read for ids; a batch with more is read as far as
 * this and no further, so one enormous call cannot hold the core.
 */
export const MAX_BATCH_COMMANDS = 5_000;

/**
 * Hands each id the fields of `args` name to `take`: the single fields, then the `ids` list.
 */
function takeIdsOf(args: object, take: (value: unknown) => void): void {
  for (const field of SINGLE_FIELDS) take(ownField(args, field));
  const many = ownField(args, "ids");
  if (Array.isArray(many)) { for (const value of many) take(value); }
}

/**
 * The ids `args` names, each once and only the plain ones, with how many that is in all. A batch
 * (`board_batch`) names its blocks inside its commands, `{ command, input }` each, so the input of
 * each command is read the same way.
 */
export function idsOf(args: unknown): { readonly ids: readonly string[]; readonly total: number } {
  const seen = new Set<string>();
  const ids: string[] = [];
  const take = (value: unknown): void => {
    if (typeof value !== "string" || !PLAIN_ID.test(value) || seen.has(value)) return;
    if (seen.size >= MAX_COUNTED) return;
    seen.add(value);
    if (ids.length < MAX_STEP_IDS) ids.push(value);
  };
  if (!isRecord(args)) return { ids, total: 0 };
  takeIdsOf(args, take);
  const commands = ownField(args, "commands");
  if (Array.isArray(commands)) {
    for (const command of commands.slice(0, MAX_BATCH_COMMANDS)) {
      const input = isRecord(command) ? ownField(command, "input") : undefined;
      if (isRecord(input)) takeIdsOf(input, take);
    }
  }
  return { ids, total: seen.size };
}

/**
 * The one line `args` gives a person to read: the first of its name, title or query that holds
 * words, cleaned of what cannot be seen and cut to `MAX_LABEL`.
 */
export function labelOf(args: unknown): string {
  if (!isRecord(args)) return "";
  for (const field of LABEL_FIELDS) {
    const value = ownField(args, field);
    if (typeof value !== "string") continue;
    const line = messageText(value.slice(0, 400).replace(/\s+/g, " "), MAX_LABEL);
    if (line !== "") return line;
  }
  return "";
}

/**
 * The kind of block `args` adds, when it names one as a plain word.
 */
export function kindOf(args: unknown): string {
  if (!isRecord(args)) return "";
  const kind = ownField(args, "kind");
  return typeof kind === "string" && PLAIN_KIND.test(kind) ? kind : "";
}

/**
 * What the call of `tool` (titled `title`) with `args` is about.
 */
export function stepDetailOf(tool: string, title: string, args: unknown): StepDetail {
  const { ids, total } = idsOf(args);
  return {
    tool,
    title: messageText(title.replace(/\s+/g, " "), 80),
    ids,
    total,
    label: labelOf(args),
    kind: kindOf(args),
  };
}
