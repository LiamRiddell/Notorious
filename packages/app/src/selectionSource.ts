/**
 * @module
 * The board on the page as a selection command reads it (#50, ADR-0101), shared by the board
 * controller and the story harness so the person's Select all, Escape and menus select exactly
 * what an agent's `board.selection.*` tools select on the board itself. Blocks and connectors come
 * from the canvas's scene; a block inside a frame hiding its contents (ADR-0090) or on a hidden
 * layer (ADR-0134) is concealed, and so is a connector touching only such blocks, and a block on a
 * locked layer is locked as a locked block is. The canvas's maps are read once per command.
 *
 * ```mermaid
 * flowchart LR
 *   SCENE["The scene: blocks, connectors, concealed"] --> SOURCE["SelectionSource"]
 *   SOURCE --> PLAN["board.selection.* plan"]
 *   PLAN --> SPLIT["Blocks and connectors"]
 *   SPLIT --> SELECT["select, selectConnectors"]
 * ```
 */
import type { SceneBlock, SceneConnector } from "@notorious/canvas";
import type { AreaMode, AreaRect, LassoLoop } from "@notorious/model/blocks";
import {
  blockFill,
  blockVariant,
  CONNECTOR_KIND,
  type SelectionItem,
  type SelectionPlan,
  type SelectionSource,
} from "@notorious/commands";

/**
 * What the scene gives a selection: its blocks and connectors, which blocks a frame or a hidden
 * layer hides, and which are locked.
 */
export interface SceneSelection {
  block(id: string): SceneBlock | undefined;
  blocks(): readonly SceneBlock[];
  connectors(): readonly SceneConnector[];
  /**
   * Connector `id`, or undefined for none: one read, not every connector.
   */
  connector?(id: string): SceneConnector | undefined;
  /**
   * The connectors with an end on block `id`, from the scene's index of ends (#1830).
   */
  connectorsTouching?(id: string): readonly SceneConnector[];
  concealed(id: string): boolean;
  /**
   * Whether a block is locked: locked itself, or on a layer locked for everyone (ADR-0134).
   */
  locked(id: string): boolean;
  /**
   * What a marquee over `area` takes in `mode`, as the pointer's does (#162).
   */
  areaHits(area: AreaRect, mode: AreaMode): readonly string[];
  /**
   * What a lasso's loop holds whole, as the pointer's lasso takes it (#169).
   */
  lassoHits(loop: LassoLoop): readonly string[];
}

/**
 * The block ends of a connector.
 */
function blockEnds(connector: SceneConnector): string[] {
  return [connector.from, connector.to].flatMap((end) => typeof end === "string" ? [end] : []);
}

/**
 * What each frame holds directly, read once from the blocks' parents.
 */
function childrenOf(blocks: readonly SceneBlock[]): ReadonlyMap<string, readonly string[]> {
  const children = new Map<string, string[]>();
  for (const block of blocks) {
    if (block.parent === null) continue;
    const held = children.get(block.parent);
    if (held === undefined) children.set(block.parent, [block.id]);
    else held.push(block.id);
  }
  return children;
}

/**
 * The blocks `id` holds at any depth, breadth first; a loop in the frames is walked once.
 */
function descendantsIn(children: ReadonlyMap<string, readonly string[]>, id: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>([id]);
  const queue = [id];
  for (let at = 0; at < queue.length; at++) {
    for (const child of children.get(queue[at] ?? "") ?? []) {
      if (seen.has(child)) continue;
      seen.add(child);
      found.push(child);
      queue.push(child);
    }
  }
  return found;
}

/**
 * The scene as a selection plan reads it. The connectors by id and what each frame holds are read
 * from the scene the first time a plan asks, then kept for the rest of the command.
 */
export function sceneSelectionSource(scene: SceneSelection): SelectionSource {
  let connectors: ReadonlyMap<string, SceneConnector> | null = null;
  let children: ReadonlyMap<string, readonly string[]> | null = null;
  const connectorMap = () => {
    connectors ??= new Map(scene.connectors().map((connector) => [connector.id, connector]));
    return connectors;
  };
  const blockItem = (block: SceneBlock): SelectionItem => {
    const fill = blockFill(block.kind, block.style);
    const variant = blockVariant(block.kind, block.style);
    return {
      id: block.id,
      kind: block.kind,
      locked: scene.locked(block.id),
      concealed: scene.concealed(block.id),
      ends: [],
      place: { x: block.x, y: block.y, w: block.w, h: block.h, parent: block.parent, z: block.z },
      ...(block.tags === undefined ? {} : { tags: block.tags }),
      ...(fill === undefined ? {} : { fill }),
      ...(variant === undefined ? {} : { variant }),
    };
  };
  // A connector is hidden when every block it attaches to is.
  const connectorItem = (connector: SceneConnector): SelectionItem => {
    const ends = blockEnds(connector);
    return {
      id: connector.id,
      kind: CONNECTOR_KIND,
      locked: false,
      concealed: ends.length > 0 && ends.every((end) => scene.concealed(end)),
      ends,
    };
  };
  return {
    item: (id) => {
      const block = scene.block(id);
      if (block !== undefined) return blockItem(block);
      const connector = scene.connector?.(id) ?? connectorMap().get(id);
      return connector === undefined ? undefined : connectorItem(connector);
    },
    // The lines at a block come from the scene's index of ends when it has one (#1830).
    ...(scene.connectorsTouching === undefined ? {} : {
      linesAt: (id: string) => (scene.connectorsTouching?.(id) ?? []).map(connectorItem),
    }),
    *items() {
      for (const block of scene.blocks()) yield blockItem(block);
      for (const connector of connectorMap().values()) yield connectorItem(connector);
    },
    descendantsOf: (id) => {
      children ??= childrenOf(scene.blocks());
      return descendantsIn(children, id);
    },
    area: (rect, mode) => scene.areaHits(rect, mode),
    lasso: (loop) => scene.lassoHits(loop),
  };
}

/**
 * A plan's selection split into the blocks and the connectors, as the scene keeps them.
 */
export function splitSelection(
  source: SelectionSource,
  plan: SelectionPlan,
): { readonly blocks: readonly string[]; readonly connectors: readonly string[] } {
  const blocks: string[] = [];
  const connectors: string[] = [];
  for (const id of plan.selection) {
    if (source.item(id)?.kind === CONNECTOR_KIND) connectors.push(id);
    else blocks.push(id);
  }
  return { blocks, connectors };
}

/**
 * A board not drawn yet: nothing to select.
 */
export const NO_SCENE: SceneSelection = Object.freeze({
  block: () => undefined,
  blocks: () => [],
  connectors: () => [],
  concealed: () => false,
  locked: () => false,
  areaHits: () => [],
  lassoHits: () => [],
});
