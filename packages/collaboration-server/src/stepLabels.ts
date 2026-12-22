/**
 * @module
 * What an undo step is called (#1738, design specification §4.11.1): the title of the first
 * command of the run that made the change ("Move blocks"), as the undo toast and an agent's answer
 * name it. A run of no command, or of one the registry does not know, has no label.
 */
import type { CommandCall } from "@notorious/protocol";

/**
 * The longest label kept, in characters.
 */
export const MAX_STEP_LABEL = 120;

/**
 * Where a command's title is read: the board's command registry, or a stand-in.
 */
export interface TitleSource {
  get(name: unknown): { readonly title: string } | undefined;
}

/**
 * The label of a run of `calls`: its first command's title, one line, at most MAX_STEP_LABEL
 * characters, or null.
 */
export function runLabel(
  registry: TitleSource,
  calls: readonly CommandCall[],
): string | null {
  const first = calls[0];
  if (first === undefined) return null;
  const title = registry.get(first.command)?.title ?? "";
  const line = title.replace(/\s+/g, " ").trim().slice(0, MAX_STEP_LABEL);
  return line === "" ? null : line;
}

/**
 * What an applied undo or redo tells its writer: the blocks it changed that are still on the
 * board, who made the later changes it left alone (#196), and what it undid or redid (#1738).
 */
export interface StepReport {
  readonly touched: readonly string[];
  readonly kept: readonly (string | null)[];
  readonly label: string | null;
  /**
   * The group of the command the step's change was the index half of (ADR-0404 §5), or null.
   */
  readonly group: string | null;
}
