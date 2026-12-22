/**
 * The names a vault may contain. Vault files and folders are named by the app (ids,
 * sequence numbers, content hashes), never typed by a person, so a strict allowlist costs
 * nothing and rules out every path trick at once: `..`, absolute paths, drive letters,
 * backslashes, NUL, control and direction-override characters, look-alike letters, and the
 * names Windows reserves.
 */
import { ArgumentError } from "@notorious/validation/errors";
import { isDeviceName } from "@notorious/protocol";

/**
 * The reasons a vault path is refused.
 */
export type VaultPathProblem =
  | "not_text"
  | "empty"
  | "too_long"
  | "too_deep"
  | "bad_segment"
  | "reserved_name";

/**
 * A vault path that was refused, with the reason.
 */
export class VaultPathError extends ArgumentError {
  readonly problem: VaultPathProblem;
  readonly path: string;

  constructor(problem: VaultPathProblem, path: string, detail: string) {
    super({
      code: "vault.path-refused",
      message: `vault path ${JSON.stringify(path.slice(0, 200))} refused: ${detail}`,
      context: { problem },
    });
    this.name = "VaultPathError";
    this.problem = problem;
    this.path = path;
  }
}

/**
 * The longest vault path accepted, in characters.
 */
export const MAX_PATH_LENGTH = 512;

/**
 * The most folders deep a vault path may go.
 */
export const MAX_PATH_DEPTH = 8;

/**
 * One file or folder name: ASCII letters, digits, `.`, `_` and `-`, not starting with a dot.
 */
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/**
 * Checks a path relative to a vault's root, written with forward slashes, and returns its
 * segments. Throws a VaultPathError naming the problem otherwise.
 */
export function parseVaultPath(path: unknown): string[] {
  if (typeof path !== "string") {
    throw new VaultPathError("not_text", `(${typeof path})`, "a path must be text");
  }
  if (path.length === 0) throw new VaultPathError("empty", path, "a path cannot be empty");
  if (path.length > MAX_PATH_LENGTH) {
    throw new VaultPathError("too_long", path, `a path is at most ${MAX_PATH_LENGTH} characters`);
  }
  const segments = path.split("/");
  if (segments.length > MAX_PATH_DEPTH) {
    throw new VaultPathError("too_deep", path, `a path is at most ${MAX_PATH_DEPTH} levels deep`);
  }
  // Each segment must be a name every platform accepts, so a vault syncs to any device.
  for (const segment of segments) {
    if (!SEGMENT.test(segment) || segment.endsWith(".")) {
      throw new VaultPathError(
        "bad_segment",
        path,
        `${
          JSON.stringify(segment.slice(0, 64))
        } is not a vault name (letters, digits, . _ - only, not starting with a dot)`,
      );
    }
    if (isDeviceName(segment)) {
      throw new VaultPathError("reserved_name", path, `${segment} is a name Windows reserves`);
    }
  }
  return segments;
}

/**
 * True when `path` is an acceptable vault path.
 */
export function isVaultPath(path: unknown): boolean {
  try {
    parseVaultPath(path);
    return true;
  } catch (error) {
    // A refused path is not one; anything else is a fault and goes on.
    if (!(error instanceof VaultPathError)) throw error;
    return false;
  }
}

/**
 * Checks a folder to list and returns its segments: `""` is the vault's root, with none, and any
 * other folder is a vault path (`parseVaultPath`).
 */
export function parseFolderPath(folder: unknown): string[] {
  return folder === "" ? [] : parseVaultPath(folder);
}
