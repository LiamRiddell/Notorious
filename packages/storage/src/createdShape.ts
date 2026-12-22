/**
 * @module
 * What a new vault makes before its manifest, as the vault describes it to a storage adapter that
 * clears a create's leftovers (ADR-0502). The vault says what a create writes; the adapter that
 * owns the disk walks the folder and removes only what matches, so a person's files are never
 * guessed at by name.
 */

/**
 * What a create makes, by path from the vault's folder (forward slashes): each answers for a whole
 * path, so a name that has the right ending but the wrong place or depth is not a create's.
 */
export interface CreatedShape {
  /**
   * Whether a file is one a create that was cut off may have left.
   */
  readonly file: (path: string) => boolean;
  /**
   * Whether a folder is one a create makes.
   */
  readonly folder: (path: string) => boolean;
  /**
   * Whether `path` is a name a create writes (the manifest included), so that
   * `<path>.<random>.part` is a file of its own that was being written.
   */
  readonly written: (path: string) => boolean;
  /**
   * A last look at everything the walk found, before anything is removed: the paths of its files
   * and folders (from the vault's folder), and a way to read one of the files (a small one; a
   * failure to read is a refusal). A create writes one of each of its files with one replica's
   * name, so a set that is more than that, or whose files hold more than a create writes, is
   * somebody else's folder and is refused whole.
   */
  readonly whole?: (
    found: { readonly files: readonly string[]; readonly folders: readonly string[] },
    read: (path: string) => Promise<Uint8Array>,
  ) => Promise<boolean>;
}
