/**
 * @module
 * Splits the story run into shards that each fit one hosted job (ADR-0663). The shard of a story
 * file is a stable hash of its path (the same one the picture compare uses for a story id,
 * pictureChunks.ts), so the shards are disjoint and together hold every file, and adding or
 * removing a story file elsewhere never moves a file from one shard to another. `--shard=2/6` is the
 * second of six. A test lists the real story files and proves every one is in exactly one shard.
 */
import { ArgumentError } from "../../packages/validation/errors.ts";
import { type ChunkSelection, inChunk, parseChunk } from "./pictureChunks.ts";

/**
 * Which shard of how many: `index` counts from 1.
 */
export type ShardSelection = ChunkSelection;

/**
 * The most shards a run may be split into.
 */
export const MAX_SHARDS = 32;

/**
 * Reads `2/6` as the second shard of six, or answers why it is not one: it must be a chunk text
 * (`index/count`) whose count is from 1 to `MAX_SHARDS`.
 */
export function parseShard(text: string): ShardSelection | string {
  const parsed = parseChunk(text);
  if (typeof parsed === "string") return parsed.replace("chunk", "shard");
  if (parsed.count > MAX_SHARDS) return `the shard count ${parsed.count} is not 1 to ${MAX_SHARDS}`;
  return parsed;
}

/**
 * The story files, as paths from the repository root with forward slashes, sorted: every
 * `packages/<package>/stories/<name>.stories.tsx`, which is what Storybook's configuration lists
 * (configuration/main.ts). Anything else in a stories folder is not a story file.
 */
export async function storyFilePaths(root: URL): Promise<string[]> {
  const found: string[] = [];
  for await (const entry of Deno.readDir(new URL("packages/", root))) {
    if (!entry.isDirectory) continue;
    const folder = `packages/${entry.name}/stories`;
    try {
      for await (const file of Deno.readDir(new URL(`${folder}/`, root))) {
        if (file.isFile && file.name.endsWith(".stories.tsx")) found.push(`${folder}/${file.name}`);
      }
    } catch (error) {
      // A package with no stories folder has no story files.
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
  }
  return found.sort();
}

/**
 * The files of `files` in `shard`, in their order.
 */
export function filesInShard(files: readonly string[], shard: ShardSelection): string[] {
  if (!Number.isInteger(shard.count) || shard.count < 1 || shard.count > MAX_SHARDS) {
    throw new ArgumentError({
      message: `the shard count ${shard.count} is not 1 to ${MAX_SHARDS}`,
    });
  }
  return inChunk(files, shard);
}

/**
 * The story files a run takes: those whose path holds one of `filters` (every file when there are
 * none), then, with a shard, only those in it. The result is the list of file filters Vitest is
 * given, each a whole path, so a filter never matches a second file.
 */
export function shardedFilters(
  files: readonly string[],
  filters: readonly string[],
  shard: ShardSelection | null,
): string[] {
  const named = filters.length === 0
    ? [...files]
    : files.filter((file) => filters.some((filter) => file.includes(filter)));
  return shard === null ? named : filesInShard(named, shard);
}
