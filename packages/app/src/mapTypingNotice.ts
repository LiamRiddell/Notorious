/**
 * @module
 * What a mind map key asks of the plan once a map has grown past what Tab and Enter lay out (#1832,
 * ADR-0520): a map of more than `MOST_TYPED_NODES` nodes keeps each new node where the key put it,
 * clear of the rest, the plan is told not to read the map (`layOut: false`), and the status line says
 * once for that map, in calm words, that Arrange lays it out. The scene answers from memory (its lines by block, its blocks by id), so the check reads at
 * most the limit's worth of nodes and costs no key a frame.
 *
 * ```mermaid
 * flowchart LR
 *   KEY["Tab or Enter"] --> ROOT["walk up to the map's root, at most MOST_TYPED_DEPTH"]
 *   ROOT --> COUNT["count the map's nodes, stop past MOST_TYPED_NODES"]
 *   COUNT -->|"more"| OFF["layOut: false, and once for this root the status line: Arrange lays it out"]
 * ```
 */
import { type MapRelation, MOST_TYPED_DEPTH, MOST_TYPED_NODES } from "@notorious/commands";
import { MIND_MAPS_FEATURE, pageFeatureIsOn } from "./pagePlugins.ts";
import { translate } from "./language.ts";

/**
 * A line as the walk reads it: the block or point each end is on.
 */
interface WalkedLine {
  readonly from: unknown;
  readonly to: unknown;
}

/**
 * The part of the scene the check reads.
 */
export interface MapReader {
  block(id: string): { readonly style: { readonly mapRoot?: unknown } } | undefined;
  connectorsTouching(id: string): readonly WalkedLine[];
}

/**
 * The map roots already told about, by scene, so the notice comes once for a map.
 */
const SAID = new WeakMap<object, Set<string>>();

/**
 * The block the first line into block `id` comes from, or undefined for none.
 */
function parentOf(scene: MapReader, id: string): string | undefined {
  for (const line of scene.connectorsTouching(id)) {
    if (line.to === id && typeof line.from === "string" && line.from !== id) return line.from;
  }
  return undefined;
}

/**
 * The root of the map holding block `id`, found within `MOST_TYPED_DEPTH` lines up, or undefined.
 */
function rootOf(scene: MapReader, id: string): string | undefined {
  const seen = new Set<string>();
  let at: string | undefined = id;
  while (at !== undefined && !seen.has(at) && seen.size < MOST_TYPED_DEPTH) {
    seen.add(at);
    if (scene.block(at)?.style.mapRoot === true) return at;
    at = parentOf(scene, at);
  }
  return undefined;
}

/**
 * Whether the map under `root` holds more than `MOST_TYPED_NODES` nodes, counting no further than
 * that.
 */
function pastTheMost(scene: MapReader, root: string): boolean {
  const seen = new Set([root]);
  const queue = [root];
  for (let at = 0; at < queue.length; at++) {
    const parent = queue[at] ?? root;
    for (const line of scene.connectorsTouching(parent)) {
      if (line.from !== parent || typeof line.to !== "string" || seen.has(line.to)) continue;
      seen.add(line.to);
      queue.push(line.to);
      if (seen.size > MOST_TYPED_NODES) return true;
    }
  }
  return false;
}

/**
 * Whether mind maps are offered on this page: false while they are held back for quality
 * (ADR-0549, ADR-0421), when Tab, Enter and the plus circles add nothing.
 */
export function mindMapsAreOn(): boolean {
  return pageFeatureIsOn(MIND_MAPS_FEATURE);
}

/**
 * The input of the command a mind map key runs for block `id`, on `side` when one was asked for:
 * when the map holding the block has more nodes than a key lays out, `layOut` is false, so the plan
 * reads none of the map, and the status line says once for that map that Arrange lays it out. The
 * scene answers from memory, so deciding costs a walk of at most the limit's worth of nodes and no
 * read of the board.
 */
export function mapKeyInput(
  scene: MapReader | null,
  id: string,
  relation: MapRelation,
  side: string | undefined,
  status: { message(text: string): void },
): { readonly id: string; readonly side?: string; readonly layOut?: false } {
  const input = side === undefined ? { id } : { id, side };
  // Moving a node up a level lays the map out whatever its size, and has no side to ask for.
  const root = scene === null || relation === "promote" ? undefined : rootOf(scene, id);
  if (scene === null || root === undefined || !pastTheMost(scene, root)) return input;
  const told = SAID.get(scene) ?? new Set<string>();
  if (!told.has(root)) status.message(translate("mmap.large"));
  SAID.set(scene, told.add(root));
  return { ...input, layOut: false };
}
