/**
 * @module
 * Why the gateway turns a `board_batch` away before it reaches the board (ADR-0357, #1567). The
 * entries are checked in order and the first refusal stands for the whole batch, so a batch is
 * all of its edits or none.
 *
 * - A command the registry does not hold now is `missing`, whether no build has it or its plugin
 *   is off: the agent can neither run nor list it either way, and a batch naming a command that
 *   does not exist keeps the code it always had. A command a held feature keeps out (ADR-0421)
 *   is `missing` too, and its message says it is held back until a later release.
 * - A command outside the session's command groups is `not_allowed`: it exists, and this agent
 *   may not run it.
 * - A command whose input would add or paste a block of a kind whose plugin is off is
 *   `not_allowed`: the command is there, and only that use of it is not.
 */
import { cutText } from "@notorious/mcp-code-mode";
import { type Scope, scopeRuns } from "./session.ts";

/**
 * What the check needs of the command registry: whether it holds an edit command now, and why
 * an input of one names a hidden kind. The registry itself is one.
 */
export interface BatchRegistry {
  edit(name: string): object | undefined;
  refusal(name: string, input: unknown): string | null;
  /**
   * Why a name is held out of the registry by a feature held back (ADR-0421), or null.
   */
  held?(name: unknown): string | null;
}

/**
 * A batch entry as the gateway has read it: a command's name and its input, unread.
 */
export interface BatchEntry {
  readonly command: string;
  readonly input: unknown;
}

/**
 * Why a batch is refused: the refusal code and a plain message naming the entry, counted from one.
 */
export interface BatchRefusal {
  readonly code: "missing" | "not_allowed";
  readonly message: string;
}

/**
 * The first entry of a batch the gateway must refuse, and why, or null when every entry may go
 * on to the board. A command name is cut to 64 characters in the message.
 */
export function batchRefusal(
  registry: BatchRegistry,
  scope: Scope,
  entries: readonly BatchEntry[],
): BatchRefusal | null {
  for (const [at, entry] of entries.entries()) {
    const name = cutText(String(entry.command), 64);
    if (registry.edit(entry.command) === undefined) {
      const held = registry.held?.(entry.command) ?? null;
      const why = held ?? `no command named ${name}`;
      return { code: "missing", message: `command ${at + 1}: ${why}` };
    }
    if (!scopeRuns(scope, entry.command)) {
      return { code: "not_allowed", message: `command ${at + 1}: this agent may not run ${name}` };
    }
    const hidden = registry.refusal(entry.command, entry.input);
    if (hidden !== null) return { code: "not_allowed", message: `command ${at + 1}: ${hidden}` };
  }
  return null;
}
