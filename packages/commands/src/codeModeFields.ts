/**
 * @module
 * A command's Code Mode fields (ADR-0413), checked when the command is registered: its search
 * words and its usage example. A bad one is a mistake in the command's declaration, refused with a
 * `CommandDeclarationError` naming the command, so it never becomes a broken search or example.
 */
import { InputError } from "@notorious/protocol";
import { ArgumentError } from "@notorious/validation/errors";
import type { Command } from "./registry.ts";

/**
 * The most search words one command may declare.
 */
export const MAX_SEARCH_WORDS = 16;

/**
 * The longest search word, in characters.
 */
export const MAX_SEARCH_WORD = 32;

/**
 * A search word: lowercase letters and digits.
 */
const SEARCH_WORD = /^[a-z0-9]+$/;

/**
 * A command whose declaration the registry refuses: a bad search word or an example its own
 * schema does not read. The cause, when there is one, is the schema's refusal.
 */
export class CommandDeclarationError extends ArgumentError {
  constructor(message: string, cause?: unknown) {
    super({
      code: "command.declaration-refused",
      message,
      ...(cause === undefined ? {} : { cause }),
    });
    this.name = "CommandDeclarationError";
  }
}

/**
 * Checks a command's search words and example: at most MAX_SEARCH_WORDS words of lowercase
 * letters and digits, and an example its own schema reads. Throws a CommandDeclarationError naming
 * the command; anything else its schema throws while reading goes on up.
 */
export function checkCodeModeFields(command: Command): void {
  const words: readonly string[] = command.searchWords ?? [];
  const declared: unknown = words;
  if (!Array.isArray(declared) || words.length > MAX_SEARCH_WORDS) {
    throw new CommandDeclarationError(
      `${command.name} declares more than ${MAX_SEARCH_WORDS} search words`,
    );
  }
  const bad = words.find((word) =>
    typeof word !== "string" || word.length > MAX_SEARCH_WORD || !SEARCH_WORD.test(word)
  );
  if (bad !== undefined) throw new CommandDeclarationError(`${command.name}: bad search word`);
  if (command.example === undefined) return;
  try {
    command.input.read(command.example, "example");
  } catch (error) {
    // Only the schema's own refusal is a bad example; any other failure is not this check's.
    if (!(error instanceof InputError)) throw error;
    throw new CommandDeclarationError(`${command.name}, its example: ${error.message}`, error);
  }
}
