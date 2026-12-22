/**
 * @module
 * How the feedback store writes files (ADR-0562): each file is written whole under a temporary
 * name and then put in place by an atomic step, so a process killed mid-write leaves a stray
 * temporary file and never a half-written item, and two writers never share a file.
 */
import { dirname, join } from "@std/path";
import { ConflictError } from "@notorious/validation/errors";

/**
 * The start of a temporary file's name; the store never lists a name that starts with it.
 */
export const TEMPORARY_PREFIX = ".tmp-";

/**
 * A name for a temporary file beside `path`, unique to this call.
 */
function temporaryPath(path: string): string {
  return join(dirname(path), `${TEMPORARY_PREFIX}${crypto.randomUUID()}`);
}

/**
 * Writes `content` to `path`, replacing what is there, in one atomic step.
 */
export async function publishFile(path: string, content: string): Promise<void> {
  const temporary = temporaryPath(path);
  await Deno.writeTextFile(temporary, content);
  try {
    await Deno.rename(temporary, path);
  } catch (error) {
    await Deno.remove(temporary).catch((left) => {
      if (!(left instanceof Deno.errors.NotFound)) throw left;
    });
    throw error;
  }
}

/**
 * Writes `content` to `path` only when nothing is there, in one atomic step: of two writers racing
 * for one name exactly one wins, and the other gets a `ConflictError`. The file appears whole or
 * not at all.
 */
export async function publishNew(path: string, content: string): Promise<void> {
  const temporary = temporaryPath(path);
  await Deno.writeTextFile(temporary, content);
  try {
    await Deno.link(temporary, path);
  } catch (error) {
    if (error instanceof Deno.errors.AlreadyExists) {
      throw new ConflictError({
        message: "another writer published this file first",
        cause: error,
      });
    }
    throw error;
  } finally {
    await Deno.remove(temporary).catch((left) => {
      if (!(left instanceof Deno.errors.NotFound)) throw left;
    });
  }
}

/**
 * The names of the files in `folder` that end in `.json` and are not temporary, sorted. A folder
 * that is not there holds none, and neither does a path below something that is a file, which
 * Windows reports as not found and Linux as not a directory.
 */
export async function jsonNames(folder: string): Promise<string[]> {
  const names: string[] = [];
  try {
    for await (const entry of Deno.readDir(folder)) {
      if (
        entry.isFile && entry.name.endsWith(".json") && !entry.name.startsWith(TEMPORARY_PREFIX)
      ) {
        names.push(entry.name);
      }
    }
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound || error instanceof Deno.errors.NotADirectory)) {
      throw error;
    }
  }
  return names.sort();
}
