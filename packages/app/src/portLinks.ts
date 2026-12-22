/**
 * @module
 * What the board's port says about links and lines in words (#1830, #1834): kept apart from
 * `pageCommands.ts`, whose port it joins by extension, so the port's own file does not grow.
 */

/**
 * The part of the board's port that speaks of lines and addresses.
 */
export interface LinkPort {
  /**
   * What a line is, in words: where it runs and its label (#1830); null for a line the board does
   * not have, or where the port cannot say.
   */
  describeLine?(id: string): string | null;
  /**
   * Copies an address that is no block link (a comment thread's, #1834) to the clipboard as text
   * and as an anchor titled `name`, saying so; false when there is nothing to copy.
   */
  copyAddress?(address: string, name: string): boolean;
}
