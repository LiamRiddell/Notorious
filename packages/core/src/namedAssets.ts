/**
 * @module
 * The registry assets a run's commands name (ADR-0404 §2, ADR-0486, #1985): a content pointer's
 * `asset` (the bare id), and a picture's or a row's file's `asset` (`<id>.<extension>`), wherever
 * they sit in a command's input (`board.block.point`, `board.image.add`, `board.table.row.attach`,
 * a block added whole, a paste). The core reads them to vouch for the assets the person may
 * point at (`personGrants`) and for the ones an agent reaches (`agentReach.ts`); the collaboration
 * server then decides every write.
 *
 * The walk is bounded, so a hostile input that is deep, wide or full of the key costs a fixed
 * amount: it reads at most `MAX_NODES` values to `MAX_DEPTH` levels and names at most the number
 * of assets a run may be vouched for.
 */
import { registryIdOf } from "@notorious/model";
import { CONTENT_ASSET_PATTERN, MAX_POINTER_GRANTS } from "@notorious/protocol/contentPointer";

/**
 * How deep the walk goes into a command's input.
 */
const MAX_DEPTH = 8;

/**
 * How many values the walk reads in all.
 */
const MAX_NODES = 5_000;

/**
 * The fields a pointer sits in: a block's `content`, an image's `image` and a row's `files`
 * (a list of them; a list's items are read as the field that holds the list). A field named
 * `asset` anywhere else is no pointer, whatever it holds.
 */
const POINTER_FIELDS: ReadonlySet<string> = new Set(["content", "image", "files"]);

/**
 * The registry id an `asset` value names, or null: the id of `<id>.<extension>`, and with `bare`
 * the bare id of a content pointer too.
 */
function idOf(value: unknown, bare: boolean): string | null {
  if (typeof value !== "string") return null;
  return bare && CONTENT_ASSET_PATTERN.test(value) ? value : registryIdOf(value);
}

/**
 * The registry ids named by the pointers in `value` (a command's input), in the order they come,
 * each once, at most `limit`: an `asset` inside a `content`, an `image` or a row's `files`; with
 * `bare` false only the pictures' and row files' `<id>.<extension>` count, not a content pointer's
 * bare id. Anything that is not data of that shape names none.
 */
export function namedAssets(
  value: unknown,
  limit: number = MAX_POINTER_GRANTS,
  bare = true,
): string[] {
  const found = new Set<string>();
  const state = { nodes: 0 };
  const walk = (node: unknown, field: string, depth: number): void => {
    if (found.size >= limit || state.nodes >= MAX_NODES || depth > MAX_DEPTH) return;
    state.nodes += 1;
    if (typeof node !== "object" || node === null) return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item, field, depth + 1);
      return;
    }
    for (const [key, child] of Object.entries(node)) {
      const id = key === "asset" && POINTER_FIELDS.has(field) ? idOf(child, bare) : null;
      if (id !== null) found.add(id);
      else walk(child, key, depth + 1);
    }
  };
  walk(value, "", 0);
  return [...found].slice(0, limit);
}
