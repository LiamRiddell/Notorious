/**
 * @module
 * The registry assets an agent's content edits name (#1677, ADR-0404 §5, ADR-0486): a dataset
 * keeps a row's files in its content document (`files`, a key of the row and the asset, valued with
 * a pointer `{ asset }`), and `vault.content.add` takes the document's first edits from the agent.
 * The run's own commands are vouched for by `agentAddVouch.ts`, but these edits go straight into the
 * document, where only the content type's schema reads them (the shape of an id, never whether the
 * agent may reach the asset). So every asset the edits name is held to the same reach as a block's
 * own pointers, and an add that names one the agent's scope does not reach is refused whole.
 *
 * The walk is bounded, so a hostile edit list that is deep, wide or full of the key costs a fixed
 * amount: it reads at most `MAX_NODES` values to `MAX_DEPTH` levels and names at most `MAX_NAMED`
 * assets; an edit list that names more is refused as one that names an asset out of reach.
 */
import { registryIdOf } from "@notorious/model";
import { CONTENT_ASSET_PATTERN } from "@notorious/protocol/contentPointer";
import { MAX_REACHED_ASSETS, reachGrants, type ReachSources } from "./agentReach.ts";

/**
 * How deep the walk goes into an edit.
 */
const MAX_DEPTH = 8;

/**
 * How many values the walk reads in all.
 */
const MAX_NODES = 20_000;

/**
 * The most assets the edits may name; one that names more is refused whole.
 */
export const MAX_NAMED = 64;

/**
 * The bare registry id a value names as an asset (the bare id of a content pointer, or the id of
 * `<id>.<extension>`), or null.
 */
function idOf(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return CONTENT_ASSET_PATTERN.test(value) ? value : registryIdOf(value);
}

/**
 * The registry ids the pointers in `edits` name, in the order they come, each once: a field
 * named `asset` anywhere in an edit's value, at any depth. Anything that is not data of that shape
 * names none. Answers null when they name more than MAX_NAMED, which is no honest add.
 */
export function assetsInEdits(edits: readonly unknown[]): string[] | null {
  const found = new Set<string>();
  const state = { nodes: 0, over: false };
  const walk = (node: unknown, depth: number): void => {
    if (state.over || state.nodes >= MAX_NODES || depth > MAX_DEPTH) return;
    state.nodes += 1;
    if (typeof node !== "object" || node === null) return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
      return;
    }
    for (const [key, child] of Object.entries(node)) {
      const id = key === "asset" ? idOf(child) : null;
      if (id !== null) {
        found.add(id);
        if (found.size > MAX_NAMED) state.over = true;
      } else {
        walk(child, depth + 1);
      }
    }
  };
  walk(edits, 0);
  return state.over ? null : [...found];
}

/**
 * Whether every asset the `edits` name is one `sources` reach: a block on a board of the agent's
 * scope shows it now, the core stored it lately, and the registry holds it, not trashed. An edit
 * list that names none is reached.
 */
export async function editsReached(
  edits: readonly unknown[],
  sources: ReachSources,
): Promise<boolean> {
  const named = assetsInEdits(edits);
  if (named === null) return false;
  for (let from = 0; from < named.length; from += MAX_REACHED_ASSETS) {
    const batch = named.slice(from, from + MAX_REACHED_ASSETS);
    // A run that points at each, which the reach reads as it reads an agent's own run.
    const commands = batch.map((asset) => ({
      command: "board.block.point",
      input: { id: "edit", asset },
    }));
    const granted = await reachGrants({ type: "run", commands }, sources);
    if (granted.length < batch.length) return false;
  }
  return true;
}
