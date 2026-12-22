/**
 * @module
 * The last good list of each provider's models (ADR-0539 decision 3, agent chat step 12b): a small
 * file for each provider in a folder of the app data folder, never in a vault, never synced and
 * never exported, so the model menu opens at once and offline. A list holds at most 500 names, each
 * a plain visible name of at most 100 characters, and the time it was read.
 *
 * A list this run kept is held in memory too, so a disk that refuses it (a full disk) still gives
 * the menu its newest list for the run.
 *
 * Every read is checked again by the rules that made the list: a file that is too large, is not
 * JSON, is not the list's shape or holds a name that is not a name reads as no list, is logged with
 * its code, and is written again by the next good discovery. A write goes to a file beside the list
 * first and is then moved over it, so a quit or a full disk mid-write leaves the last good list. The
 * file's name is the provider's id, which is a ULID or refused, so no id can name a path outside
 * the folder.
 *
 * ```mermaid
 * flowchart LR
 *   GOOD["a good discovery"] -->|"write beside, then move over"| FILE[("modelLists/id.json")]
 *   FILE -->|"read, checked again"| LIST["names, read time, cut"]
 *   BAD["corrupt, oversized, not a list"] -->|"logged"| NONE["no list"]
 *   REMOVED["provider removed"] -->|"delete"| FILE
 * ```
 */
import { join } from "@std/path";
import {
  MAX_DISCOVERED_MODELS,
  MAX_DISCOVERED_NAME,
  modelNamesOf,
} from "@notorious/ai-providers/discovery";
import { AGENT_MODEL_ID } from "@notorious/protocol";
import { boolean, check, checkJson, list, number, object, text } from "@notorious/validation";
import { ArgumentError, IOError } from "@notorious/validation/errors";
import { logFailure } from "./failureLog.ts";

/**
 * The most bytes of a list file read: 500 names of 100 characters, and room for the rest.
 */
export const MAX_LIST_FILE_BYTES = 128 * 1024;

/**
 * A list as kept: the names, when they were read (milliseconds since 1970) and whether the
 * provider's list was longer and was cut.
 */
export const MODEL_LIST = object({
  read: number({ min: 0, max: 8_640_000_000_000_000, whole: true }),
  cut: boolean(),
  models: list(text({ min: 1, max: MAX_DISCOVERED_NAME }), { max: MAX_DISCOVERED_MODELS }),
});

/**
 * One provider's last good list.
 */
export interface ModelList {
  readonly read: number;
  readonly cut: boolean;
  readonly models: readonly string[];
}

/**
 * The last good lists, in a folder or, with no folder, in memory (a core with no app data folder).
 */
export class ProviderLists {
  readonly #folder: string | null;
  readonly #memory = new Map<string, ModelList>();
  // What the file of each provider held when it was last read, by its size and time, so the app
  // snapshot, which asks every time, reads and checks a file once for as long as it is not changed.
  readonly #seen = new Map<string, { readonly mark: string; readonly list: ModelList | null }>();

  constructor(folder: string | null) {
    this.#folder = folder;
  }

  /**
   * The last good list of a provider, or null when there is none or the file is not one.
   */
  async read(provider: string): Promise<ModelList | null> {
    const file = this.#file(provider);
    // What this run kept last is the newest there is, even when the disk refused it.
    const held = this.#memory.get(provider);
    if (held !== undefined || file === null) return held ?? null;
    let content: string;
    let mark: string;
    try {
      const information = await Deno.stat(file);
      mark = `${information.mtime?.getTime() ?? 0}:${information.size}`;
      const seen = this.#seen.get(provider);
      if (seen?.mark === mark) return seen.list;
      if (!information.isFile || information.size > MAX_LIST_FILE_BYTES) {
        return this.#remember(provider, mark, unreadable(1));
      }
      content = await Deno.readTextFile(file);
    } catch (error) {
      // No file yet is the ordinary case; a file that cannot be read is logged as well.
      if (!(error instanceof Deno.errors.NotFound)) logFailure(error);
      this.#seen.delete(provider);
      return null;
    }
    return this.#remember(provider, mark, readList(content));
  }

  #remember(provider: string, mark: string, list: ModelList | null): ModelList | null {
    this.#seen.set(provider, { mark, list });
    return list;
  }

  /**
   * Keeps a list as the provider's last good one. A disk that refuses (a full disk) throws a typed
   * error, and the list is kept in memory for this run, so the menu still has it.
   */
  async write(provider: string, kept: ModelList): Promise<void> {
    this.#memory.set(provider, kept);
    this.#seen.delete(provider);
    const file = this.#file(provider);
    const folder = this.#folder;
    if (file === null || folder === null) return;
    const beside = `${file}.writing`;
    try {
      await Deno.mkdir(folder, { recursive: true });
      await Deno.writeTextFile(beside, JSON.stringify(kept));
      await Deno.rename(beside, file);
    } catch (error) {
      throw new IOError({
        message: "the list of a provider's models could not be kept",
        part: "core",
        cause: error,
      });
    }
  }

  /**
   * Deletes a provider's list; a provider with none is not an error.
   */
  async remove(provider: string): Promise<void> {
    this.#memory.delete(provider);
    this.#seen.delete(provider);
    const file = this.#file(provider);
    if (file === null) return;
    // The file and the temporary file a write that was cut short may have left beside it.
    for (const path of [file, `${file}.writing`]) {
      await Deno.remove(path).catch((error) => {
        if (!(error instanceof Deno.errors.NotFound)) throw error;
      });
    }
  }

  /**
   * Deletes every list file whose provider is not in `known`, and every temporary file: what a
   * crash between removing a provider and removing its list leaves behind. Only files named like a
   * provider's are touched; anything else in the folder is left alone.
   */
  async sweep(known: ReadonlySet<string>): Promise<void> {
    for (const held of [...this.#memory.keys()]) if (!known.has(held)) this.#memory.delete(held);
    for (const held of [...this.#seen.keys()]) if (!known.has(held)) this.#seen.delete(held);
    const folder = this.#folder;
    if (folder === null) return;
    const names: string[] = [];
    try {
      for await (const entry of Deno.readDir(folder)) names.push(entry.name);
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return;
      throw error;
    }
    for (const name of names) {
      const found = /^([0-9A-HJKMNP-TV-Z]{26})\.json(\.writing)?$/.exec(name);
      if (found === null) continue;
      if (found[2] !== undefined || !known.has(found[1] ?? "")) {
        await Deno.remove(join(folder, name)).catch((error) => logFailure(error));
      }
    }
  }

  /**
   * The path of a provider's file, or null with no folder. An id that is not a ULID is refused.
   */
  #file(provider: string): string | null {
    const id = check(AGENT_MODEL_ID, provider);
    if (!id.ok) {
      throw new ArgumentError({
        message: "that is not a provider id",
        context: { argument: "provider" },
      });
    }
    return this.#folder === null ? null : join(this.#folder, `${id.value}.json`);
  }
}

/**
 * Logs a file that is not a list, with its code, and reads as no list.
 */
function unreadable(count: number): null {
  logFailure(
    new IOError({
      code: "provider.unreadable",
      message: "a list of a provider's models could not be read and is read as none",
      context: { problems: count },
    }),
  );
  return null;
}

/**
 * Reads a list file's text: its shape by the schema, and its names again by the rules of discovery
 * (plain, at most 100 characters, none twice, no prototype name), so a file edited by hand is
 * never trusted more than a server.
 */
export function readList(content: string): ModelList | null {
  const read = checkJson(MODEL_LIST, content);
  if (!read.ok) return unreadable(1);
  const names = modelNamesOf({ data: read.value.models.map((id) => ({ id })) });
  if (names === null) return unreadable(1);
  return { read: read.value.read, cut: read.value.cut, models: names.models };
}
