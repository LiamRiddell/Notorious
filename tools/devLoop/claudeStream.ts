/**
 * @module
 * Reads the lines `claude -p --output-format stream-json` prints and says what the agent is doing:
 * a short progress line when it starts to edit a file or run a command, and the final answer. Every
 * line is data from a process: it is parsed, checked for its shape and never trusted.
 */
import { ownField } from "@notorious/validation";
import { EDIT_TOOLS } from "./editTools.ts";
import { formatTargets } from "./safety.ts";

/**
 * The limits of the stream's final answer. `note` is the short closing note a thread shows; `reply`
 * is the most the whole answer may hold before it is refused, so a runaway reply cannot fill memory.
 */
export const STREAM_LIMITS = { note: 4_000, reply: 200_000 } as const;

/**
 * What one line of the stream means. A `done` line carries `text`, the short closing note for
 * people to read, and `full`, the whole answer for a caller that parses it (empty, with `oversized`
 * true, when the answer passed `STREAM_LIMITS.reply`).
 */
export type StreamMeaning =
  | { readonly kind: "progress"; readonly text: string }
  | { readonly kind: "text"; readonly text: string }
  | {
    readonly kind: "done";
    readonly ok: boolean;
    readonly text: string;
    readonly full: string;
    readonly oversized: boolean;
  }
  | { readonly kind: "ignore" };

const IGNORE: StreamMeaning = { kind: "ignore" };

/**
 * The files the agent's edit tools name in one stream line, every block of it. Undo puts back only
 * these, so a file the owner changed while the agent worked is never reverted as the agent's.
 */
export function editedFiles(raw: string): string[] {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return [];
  }
  const content = ownField(ownField(value, "message"), "content");
  if (ownField(value, "type") !== "assistant" || !Array.isArray(content)) return [];
  const files: string[] = [];
  for (const block of content) {
    const name = ownField(block, "name");
    if (ownField(block, "type") !== "tool_use" || typeof name !== "string") continue;
    const field = Object.hasOwn(EDIT_TOOLS, name) ? EDIT_TOOLS[name] : undefined;
    const file = field === undefined ? undefined : ownField(ownField(block, "input"), field);
    if (typeof file === "string") files.push(file);
  }
  return files;
}

/**
 * The files the shell commands in one stream line rewrite (`deno fmt <files>`), so a thread holds
 * the lease of a file its formatter writes as it does of one its edit tool writes.
 */
export function formattedFiles(raw: string): string[] {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return [];
  }
  const content = ownField(ownField(value, "message"), "content");
  if (ownField(value, "type") !== "assistant" || !Array.isArray(content)) return [];
  return content.flatMap((block) => {
    if (ownField(block, "type") !== "tool_use" || ownField(block, "name") !== "Bash") return [];
    const command = ownField(ownField(block, "input"), "command");
    return typeof command === "string" ? formatTargets(command) : [];
  });
}

/**
 * The words for one tool use, or null when it is not worth a line.
 */
function toolWords(block: unknown): string | null {
  const name = ownField(block, "name");
  if (ownField(block, "type") !== "tool_use" || typeof name !== "string") return null;
  const input = ownField(block, "input");
  const field = Object.hasOwn(EDIT_TOOLS, name) ? EDIT_TOOLS[name] : undefined;
  if (field !== undefined) {
    const file = ownField(input, field);
    return typeof file === "string" ? `Editing ${shortPath(file)}` : "Editing a file";
  }
  if (name === "Read" || name === "Grep" || name === "Glob") return "Reading the code";
  return name === "Bash" ? "Running a command" : null;
}

/**
 * The tail of a path, so a progress line stays short and shows no home folder.
 */
export function shortPath(path: string): string {
  const parts = path.replaceAll("\\", "/").split("/");
  return parts.slice(-3).join("/").slice(0, 120);
}

/**
 * The words of a text delta of the stream (`--include-partial-messages`), or nothing for any other
 * event. Only the agent's own turn counts, never a sub agent's.
 */
function textDelta(value: unknown): StreamMeaning {
  const event = ownField(value, "event");
  const delta = ownField(event, "delta");
  const text = ownField(delta, "text");
  const own = ownField(value, "parent_tool_use_id") === null;
  const fits = ownField(event, "type") === "content_block_delta" &&
    ownField(delta, "type") === "text_delta" && typeof text === "string";
  return own && fits && typeof text === "string" ? { kind: "text", text } : IGNORE;
}

/**
 * What one line of the agent's output means; a line that is not JSON or not the expected shape is
 * ignored.
 */
export function readStreamLine(raw: string): StreamMeaning {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return IGNORE;
  }
  // The stream carries many fields this code does not use, so fields are read one by one rather
  // than through a closed shape.
  const type = ownField(value, "type");
  if (type === "result") {
    const result = ownField(value, "result");
    const failed = ownField(value, "subtype") !== "success" || ownField(value, "is_error") === true;
    const whole = typeof result === "string" ? result.trim() : "";
    const oversized = whole.length > STREAM_LIMITS.reply;
    return {
      kind: "done",
      ok: !failed,
      text: whole.slice(0, STREAM_LIMITS.note),
      full: oversized ? "" : whole,
      oversized,
    };
  }
  if (type === "stream_event") return textDelta(value);
  if (type !== "assistant") return IGNORE;
  const content = ownField(ownField(value, "message"), "content");
  if (!Array.isArray(content)) return IGNORE;
  for (const block of content) {
    const words = toolWords(block);
    if (words !== null) return { kind: "progress", text: words };
  }
  return IGNORE;
}
