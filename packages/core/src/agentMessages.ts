/**
 * @module
 * What an agent may read of a failure (#800). The core's own messages and the operating
 * system's can name the person's folders, such as `Trip is no longer at C:\Users\...`, and an
 * agent works inside a vault, never with the person's disk, so a failure is told to an agent with
 * each folder the core knows replaced by a plain name for it, and a message still naming an
 * absolute path is replaced whole. The person's own window still shows the folder.
 */

/**
 * A folder the core knows, and the words an agent reads in its place.
 */
export interface KnownFolder {
  readonly path: string;
  readonly label: string;
}

/**
 * The longest failure an agent is told, in characters.
 */
export const MAX_AGENT_MESSAGE = 500;

/**
 * What an agent is told in place of a failure that still names an absolute path.
 */
export const HIDDEN_FAILURE = "the vault could not finish that";

/**
 * The start of an absolute path: a drive letter, a network share, or a POSIX folder people's
 * files live under.
 */
const ABSOLUTE_PATH =
  /(?:^|[\s'"(=])(?:[A-Za-z]:[\\/]|\\\\[^\s\\]|\/(?:Users|home|root|var|tmp|private|mnt|Volumes|media|opt|srv)\/)/;

/**
 * `message` as an agent may read it: each of `folders` replaced by its label (the longest first,
 * so a vault inside another known folder is named as the vault), in the separators of either
 * system, then cut to MAX_AGENT_MESSAGE; HIDDEN_FAILURE when an absolute path is still in it.
 */
export function withoutFolders(message: string, folders: readonly KnownFolder[]): string {
  let shown = message.slice(0, MAX_AGENT_MESSAGE * 8);
  // A folder of one character (a bare root) would match inside any word, so it is not replaced.
  const known = folders.filter((folder) => folder.path.length > 1)
    .toSorted((first, second) => second.path.length - first.path.length);
  for (const folder of known) {
    const forms = new Set([
      folder.path,
      folder.path.replaceAll("\\", "/"),
      folder.path.replaceAll("/", "\\"),
    ]);
    // Replaced by a function, so a `$` in a vault's name is never read as a replacement pattern.
    for (const form of forms) shown = shown.replaceAll(form, () => folder.label);
  }
  if (ABSOLUTE_PATH.test(shown)) return HIDDEN_FAILURE;
  return shown.slice(0, MAX_AGENT_MESSAGE);
}
