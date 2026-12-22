/**
 * @module
 * The words people use for some shared commands that their names and titles do not carry, for
 * Code Mode's API search (ADR-0413): "connect with an arrow" for `board.connector.add`. A plugin
 * package gives its own commands' words on the command itself (`searchWords`).
 */
import type { Command } from "./registry.ts";

/**
 * The search words of shared commands, by command name.
 */
export const SHARED_SEARCH_WORDS: Readonly<Record<string, readonly string[]>> = {
  "board.block.reparent": ["move", "into", "out", "frame", "container", "parent", "nest"],
  "board.block.style": ["color", "fill", "recolor", "paint", "font", "border", "sticky"],
  "board.connector.add": ["connect", "arrow", "line", "link", "join", "draw"],
};

/**
 * The command with its shared search words, or the command itself when it has none listed or
 * already names its own.
 */
export function withSearchWords<Item extends Command>(command: Item): Item {
  const words = SHARED_SEARCH_WORDS[command.name];
  if (words === undefined || command.searchWords !== undefined) return command;
  return { ...command, searchWords: words };
}
