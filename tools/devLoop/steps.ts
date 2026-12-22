/**
 * @module
 * Turns the agent's stream into the steps of a thread as the run happens: its words as it works,
 * and one step for each tool it uses, written when the tool starts and again when it ends, with
 * how long it took and, for a file edit, the change. Every stream line is data from a process: it
 * is parsed and checked, never trusted. A run that stops, crashes or is closed with a step still
 * open ends that step, so a thread never shows work that is no longer happening.
 */
import { ownField } from "@notorious/validation";
import { loggedFallback } from "@notorious/validation/errorReports";
import { FEEDBACK_LIMITS } from "../devFeedback/schema.ts";
import {
  DIFF_LIMIT,
  encodeStep,
  OUTPUT_LIMIT,
  type StepLine,
  type StepState,
} from "../devFeedback/steps.ts";
import { shortPath } from "./claudeStream.ts";
import { SECRET_NAME } from "./safety.ts";

/**
 * The most steps and spoken lines one run writes, so a runaway run cannot fill a thread.
 */
export const RUN_LIMITS = { steps: 60, said: 20 } as const;

/**
 * Where a step or a spoken line is written: the thread, as an event of that kind.
 */
export type WriteLine = (kind: "step" | "said", text: string) => Promise<unknown>;

const EDIT_FIELDS: Readonly<Record<string, string>> = {
  Edit: "file_path",
  Write: "file_path",
  MultiEdit: "file_path",
  NotebookEdit: "notebook_path",
};

/**
 * A line of code shown in a change, cut to a readable length with control characters removed.
 */
function tidy(line: string): string {
  return withoutControlCharacters(line).slice(0, 160).toWellFormed();
}

/**
 * The text with every control character removed except the tab and the line break, so a line can
 * never carry an escape sequence. Read by code point, not by a pattern, so no control character
 * appears in a regular expression.
 */
function withoutControlCharacters(text: string): string {
  let kept = "";
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    if (code === 9 || code === 10 || (code >= 32 && code !== 127)) kept += character;
  }
  return kept;
}

/**
 * The most characters of one text searched for secrets, so a very long value cannot make the search
 * slow.
 */
const SCAN_LIMIT = 4_000;

/**
 * Matches a terminal color or cursor sequence: the escape character, a bracket, then parameters.
 */
const TERMINAL_SEQUENCE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`, "g");

/**
 * The change one old text and its new text make, as lines starting with `-` and `+`, with the
 * lines both share at the start and end left out. Whole lines only; a diff in the usual sense
 * needs the file, which the agent's tool input does not carry.
 */
export function changeLines(before: string, after: string): string[] {
  const old = before.split("\n");
  const next = after.split("\n");
  let start = 0;
  while (start < old.length && start < next.length && old[start] === next[start]) start++;
  let end = 0;
  while (
    end < old.length - start && end < next.length - start &&
    old[old.length - 1 - end] === next[next.length - 1 - end]
  ) end++;
  return [
    ...old.slice(start, old.length - end).map((line) => `- ${tidy(line)}`),
    ...next.slice(start, next.length - end).map((line) => `+ ${tidy(line)}`),
  ];
}

/**
 * The change a file-editing tool use makes, cut to what one step carries; undefined for any other
 * tool or an input of the wrong shape.
 */
export function diffOfToolUse(name: string, input: unknown): string | undefined {
  // Each editing tool carries its change in its own input fields; any other tool has none to show.
  const lines: string[] = [];
  if (name === "Edit") {
    const before = ownField(input, "old_string");
    const after = ownField(input, "new_string");
    if (typeof before === "string" && typeof after === "string") {
      lines.push(...changeLines(before, after));
    }
  } else if (name === "MultiEdit") {
    const edits = ownField(input, "edits");
    for (const edit of Array.isArray(edits) ? edits.slice(0, 20) : []) {
      const before = ownField(edit, "old_string");
      const after = ownField(edit, "new_string");
      if (typeof before === "string" && typeof after === "string") {
        lines.push(...changeLines(before, after), "@@");
      }
    }
  } else if (name === "Write") {
    const content = ownField(input, "content");
    if (typeof content === "string") lines.push(...changeLines("", content));
  }
  if (lines.length === 0) return undefined;
  let diff = hideSecrets(lines.join("\n").slice(0, SCAN_LIMIT));
  if (diff.length > DIFF_LIMIT) {
    diff = `${diff.slice(0, DIFF_LIMIT - 40).trimEnd()}\n... ${lines.length} lines in all`;
  }
  return diff.slice(0, DIFF_LIMIT).toWellFormed();
}

/**
 * The words of a step while its tool runs.
 */
export function labelOfToolUse(name: string, input: unknown): string {
  const field = Object.hasOwn(EDIT_FIELDS, name) ? EDIT_FIELDS[name] : undefined;
  if (field !== undefined) {
    const file = ownField(input, field);
    return typeof file === "string" ? `Editing ${shortPath(file)}` : "Editing a file";
  }
  if (name === "Read") {
    const file = ownField(input, "file_path");
    return typeof file === "string" ? `Reading ${shortPath(file)}` : "Reading a file";
  }
  if (name === "Grep" || name === "Glob") return "Searching the code";
  if (name === "Bash") {
    const command = ownField(input, "command");
    return typeof command === "string"
      ? `Running ${hideSecrets(tidy(command)).slice(0, 100)}`
      : "Running a command";
  }
  return `Using ${name.slice(0, 40)}`;
}

/**
 * What a tool acted on, for a step's row: the path, the command or the search pattern.
 */
export function targetOfToolUse(name: string, input: unknown): string | undefined {
  const field = name === "Bash"
    ? "command"
    : name === "Grep" || name === "Glob"
    ? "pattern"
    : name === "Read"
    ? "file_path"
    : Object.hasOwn(EDIT_FIELDS, name)
    ? EDIT_FIELDS[name]
    : undefined;
  const value = field === undefined ? undefined : ownField(input, field);
  if (typeof value !== "string" || value === "") return undefined;
  return name === "Bash" || name === "Grep" || name === "Glob"
    ? hideSecrets(tidy(value)).slice(0, 160)
    : shortPath(value);
}

/**
 * Values that look like secrets are replaced in text a thread would show: `NAME=value` where the
 * name says key, token, secret or password; the usual key shapes; and private key blocks.
 */
export function hideSecrets(words: string): string {
  return words
    .replace(
      /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
      "[hidden private key]",
    )
    .replace(
      /\b([A-Za-z0-9_.-]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH)[A-Za-z0-9_.-]*)(\s*[=:]\s*)("[^"\n]*"|'[^'\n]*'|\S+)/gi,
      "$1$2[hidden]",
    )
    .replace(
      /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,})/g,
      "[hidden]",
    )
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, "$1[hidden]");
}

/**
 * A tool's response as text a step carries: the text of its blocks, with escape sequences and
 * control characters removed, secret-looking values hidden, and cut to the limit. A response about
 * a file that may hold a secret is never shown.
 */
export function outputOfResult(
  content: unknown,
  target: string | undefined,
): { readonly output: string; readonly cut: number } | undefined {
  const parts: unknown[] = typeof content === "string"
    ? [content]
    : Array.isArray(content)
    ? content.map((block) => ownField(block, "text"))
    : [];
  const joined = withoutControlCharacters(
    parts.filter((part) => typeof part === "string").join("\n").replace(TERMINAL_SEQUENCE, ""),
  ).trimEnd();
  if (joined === "") return undefined;
  if (target !== undefined && SECRET_NAME.test(target)) {
    return { output: "[hidden: the file may hold a secret]", cut: 0 };
  }
  // Only the part a step carries is searched for secrets (plus a margin so one is not split at the
  // edge), so a huge response cannot make the search slow.
  const shown = joined.slice(0, OUTPUT_LIMIT + 200);
  const hidden = hideSecrets(shown);
  return hidden.length > OUTPUT_LIMIT || joined.length > shown.length
    ? {
      output: hidden.slice(0, OUTPUT_LIMIT).toWellFormed(),
      cut: Math.max(0, joined.length - OUTPUT_LIMIT),
    }
    : { output: hidden, cut: 0 };
}

interface OpenStep {
  readonly line: StepLine;
  readonly startedAt: number;
}

/**
 * Follows one run: feed it every stream line, close it when the run ends.
 */
export class StepTracker {
  readonly #write: WriteLine;
  readonly #now: () => number;
  readonly #quietWords: boolean;
  readonly #open = new Map<string, OpenStep>();
  #chain: Promise<unknown> = Promise.resolve();
  #steps = 0;
  #said = 0;

  /**
   * `quietWords` keeps the agent's spoken text out of the thread: the read only design step answers
   * in JSON, which is data for the loop and never a line for a person.
   */
  constructor(write: WriteLine, now: () => number = Date.now, quietWords = false) {
    this.#write = write;
    this.#now = now;
    this.#quietWords = quietWords;
  }

  /**
   * Reads one stream line and writes what it shows. Writes keep their order and never throw.
   */
  feed(raw: string): void {
    // A line that is not JSON or not a message is ignored; a message's blocks are read one by one.
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return;
    }
    const type = ownField(value, "type");
    const content = ownField(ownField(value, "message"), "content");
    if (!Array.isArray(content) || (type !== "assistant" && type !== "user")) return;
    for (const block of content) {
      if (type === "assistant") this.#assistantBlock(block);
      else this.#resultBlock(block);
    }
  }

  #assistantBlock(block: unknown): void {
    // Words become a spoken line; a tool use becomes a running step with its change, within limits.
    const kind = ownField(block, "type");
    if (kind === "text") {
      if (this.#quietWords) return;
      const words = ownField(block, "text");
      if (typeof words === "string" && words.trim() !== "" && this.#said < RUN_LIMITS.said) {
        this.#said++;
        this.#queue("said", words.trim().slice(0, FEEDBACK_LIMITS.note));
      }
    } else if (kind === "tool_use") {
      const id = ownField(block, "id");
      const name = ownField(block, "name");
      if (typeof id !== "string" || typeof name !== "string") return;
      if (!/^[A-Za-z0-9_-]{1,80}$/.test(id) || this.#steps >= RUN_LIMITS.steps) return;
      this.#steps++;
      const input = ownField(block, "input");
      const diff = diffOfToolUse(name, input);
      const target = targetOfToolUse(name, input);
      const line: StepLine = {
        id,
        tool: name.slice(0, 40) || "tool",
        label: labelOfToolUse(name, input),
        state: "running",
        ...(target === undefined ? {} : { target }),
        ...(diff === undefined ? {} : { diff }),
      };
      this.#open.set(id, { line, startedAt: this.#now() });
      this.#queue("step", encodeStep(line));
    }
  }

  #resultBlock(block: unknown): void {
    const id = ownField(block, "tool_use_id");
    if (ownField(block, "type") !== "tool_result" || typeof id !== "string") return;
    const open = this.#open.get(id);
    const shown = outputOfResult(ownField(block, "content"), open?.line.target);
    this.#end(id, ownField(block, "is_error") === true ? "failed" : "done", shown);
  }

  #end(
    id: string,
    state: StepState,
    shown?: { readonly output: string; readonly cut: number },
  ): void {
    const open = this.#open.get(id);
    if (open === undefined) return;
    this.#open.delete(id);
    // The ending line leaves out the change (the first line holds it) so the result has room.
    const ended: StepLine = {
      ...open.line,
      diff: undefined,
      state,
      ms: Math.max(0, this.#now() - open.startedAt),
      ...(shown === undefined ? {} : { output: shown.output, cut: shown.cut }),
    };
    this.#queue("step", encodeStep(ended));
  }

  #queue(kind: "step" | "said", words: string): void {
    this.#chain = this.#chain.then(() => this.#write(kind, words)).catch((error: unknown) =>
      loggedFallback(error, undefined, "process")
    );
  }

  /**
   * Waits for every write queued so far to land, so a status written next comes after them.
   */
  async flush(): Promise<void> {
    await this.#chain;
  }

  /**
   * Ends every step still open as stopped (the run was stopped or finished) or failed (it
   * crashed) and waits for every write to land.
   */
  async close(state: "stopped" | "failed"): Promise<void> {
    for (const id of [...this.#open.keys()]) this.#end(id, state);
    await this.#chain;
  }
}
