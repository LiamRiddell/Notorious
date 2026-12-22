/**
 * @module
 * What a line drawn from a block and dropped on the empty board offers (#118): a picker of the
 * kinds of block it can end on, the start block's kind first, as the reference whiteboard and a
 * design tool offer one. Choosing a kind adds that block, sized and colored as the start block
 * where its kind takes it, placed so the line ends at the middle of its side facing back along the
 * line, and the connector to it, as one change. Dismissing the picker keeps the line with a free
 * end where it was dropped (ADR-0089). The picker is the connectors plugin's (ADR-0397): the board
 * controller and the Storybook harness make one for each board through
 * `PagePlugin.lines.lineDrops`, so both build the same rows and the same commands, and with the
 * plugin off a dropped line is let go.
 *
 * ```mermaid
 * flowchart LR
 *   DROP["A line dropped on the empty board"] --> PICK["Picker: the start block's kind first"]
 *   PICK -->|"a kind"| MAKE["board.block.add and board.connector.add, one change"]
 *   PICK -->|"Escape or a click away"| FREE["board.connector.add with a free end"]
 * ```
 */
import { failure } from "@notorious/app/plugin";
import {
  blockDefinition,
  type BlockKind,
  facingBackSide,
  lineOrigin,
  readStyle,
  sideOrigin,
} from "@notorious/model/blocks";
import {
  addBlock,
  type CommandCall,
  connectBlocks,
  kindIsShown,
  kindNoun,
  type LineDrop,
  type LineDropHost,
  type LineDrops,
  type MenuEntry,
  type Point,
  type SceneBlock,
  viewOf,
  viewsInOrder,
} from "@notorious/app/plugin";

/**
 * The kinds a dropped line offers, in the board's order after the start block's own: the cards
 * with an add tool of their own, the cards a flow is drawn with. A frame is left out, as the
 * reference whiteboard leaves out its frames, and so is a kind that links to a board, which needs a
 * board to link, a drawing, which only the pen draws, a stamp, a mark rather than a step of a flow
 * (#1310), a table, which is made with its columns rather than at the end of a flow (ADR-0331), and
 * a Mermaid diagram, a whole diagram of its own rather than a step of one (#1412). Read from the
 * views when asked, so a kind a plugin package hands in when the page is composed (a shape) is
 * offered too.
 */
export function allDropKinds(): BlockKind[] {
  // Read when asked, never at load, so a kind a plugin package hands in (the sticky, #1544) is
  // offered once the page is composed.
  return viewsInOrder().flatMap((view) => {
    const fields = view.definition.fields;
    return view.tool !== null && view.definition.layer === "card" && !fields.target &&
        fields.points !== true && fields.stamp !== true && fields.table !== true &&
        fields.diagram !== true
      ? [view.kind]
      : [];
  });
}

/**
 * The kinds the picker lists: the start block's kind first when it is one of `allDropKinds`, then
 * the rest in their order.
 */
export function dropKinds(start: string | undefined): BlockKind[] {
  // A kind whose plugin is off is not offered (#1560); the list is read when the picker opens.
  const kinds = allDropKinds().filter(kindIsShown);
  const first = kinds.find((kind) => kind === start);
  return first === undefined ? kinds : [first, ...kinds.filter((kind) => kind !== first)];
}

/**
 * The side of the new block that faces back along the line from `origin` to `point`: its top
 * when the line runs mostly down, its left when it runs mostly right, and so on.
 */
export const facingSide = facingBackSide;

/**
 * The size a block of `kind` added at a dropped line's end takes: the start block's, or its own
 * for a kind whose width follows its text (a text block), which `sized` says is not given.
 */
export function droppedSize(
  kind: string,
  start: { readonly w: number; readonly h: number },
): { readonly w: number; readonly h: number; readonly sized: boolean } {
  const definition = blockDefinition(kind);
  const sized = viewOf(kind)?.card?.autoWidth === undefined;
  if (definition === undefined || sized) return { w: start.w, h: start.h, sized: true };
  return { w: definition.defaultSize.w, h: definition.defaultSize.h, sized: false };
}

/**
 * The commands that add a block of `kind` where a line was dropped and connect the start block
 * to it, as one change: the block at the start block's size and with the start block's style
 * fields its kind takes (a text block at its own size), the middle of its side facing back along
 * the line on the drop point, and the connector from the start block's anchor to that side.
 * Answers the new block's and connector's ids, or no calls for a kind that is no kind.
 */
export function droppedBlockCalls(
  drop: LineDrop,
  kind: BlockKind,
  start: SceneBlock,
  blocks: readonly SceneBlock[],
  ids: { readonly block: string; readonly connector: string },
): { readonly calls: CommandCall[]; readonly block: string; readonly connector: string } {
  const definition = blockDefinition(kind);
  if (definition === undefined) return { calls: [], ...ids };
  const { w, h, sized } = droppedSize(kind, start);
  const side = facingBackSide(lineOrigin(start, drop.fromAnchor), drop.point);
  const style = readStyle(definition, start.style);
  const added = addBlock(kind, drop.point, blocks, ids.block, "", undefined, {
    origin: sideOrigin(side, w, h),
    ...(sized ? { width: w, height: h } : {}),
    ...(Object.keys(style).length === 0 ? {} : { style }),
  });
  if (added.calls.length === 0) return { calls: [], ...ids };
  const line = connectBlocks(drop.from, ids.block, ids.connector, {
    fromAnchor: drop.fromAnchor,
    toAnchor: side,
  }, drop.style);
  return { calls: [...added.calls, ...line], ...ids };
}

/**
 * The command that keeps a dropped line with a free end where it fell, when the picker is
 * dismissed (ADR-0089).
 */
export function freeLineCalls(drop: LineDrop, connector: string): CommandCall[] {
  return connectBlocks(
    drop.from,
    drop.point,
    connector,
    { fromAnchor: drop.fromAnchor },
    drop.style,
  );
}

/**
 * The picker's rows: one per kind, named and drawn as its add tool is, each choosing its kind.
 */
export function dropEntries(
  kinds: readonly BlockKind[],
  choose: (kind: BlockKind) => void,
): MenuEntry[] {
  return kinds.flatMap((kind): MenuEntry[] => {
    const view = viewOf(kind);
    if (view === undefined) return [];
    const noun = kindNoun(kind, "title");
    const icon = view.tool?.icon;
    return [{
      label: noun,
      ...(icon === undefined ? {} : { icon }),
      run: () => choose(kind),
    }];
  });
}

/**
 * What the person is told when the block a dropped line started from was removed meanwhile.
 */
export const START_GONE = "The block the line started from was removed, so nothing was added";

/**
 * The picker for a line dropped on the empty board (#118): it opens where the line was released,
 * the line drawn until a choice or a dismissal settles it. One drop is open at a time; settling
 * one twice, or one that a newer drop replaced, changes nothing.
 */
export class LineDropPicker implements LineDrops {
  readonly #host: LineDropHost;
  #open: LineDrop | null = null;

  constructor(host: LineDropHost) {
    this.#host = host;
  }

  /**
   * A line was dropped at `drop.point`, released at `at` in the window: the picker opens there.
   */
  dropped(drop: LineDrop, at: Point): void {
    this.#open = drop;
    this.#host.pick(at, drop);
  }

  /**
   * The picker's rows: the kinds the line can end on, the start block's first.
   */
  entries(drop: LineDrop): MenuEntry[] {
    const start = this.#host.block(drop.from);
    return dropEntries(dropKinds(start?.kind), (kind) => void this.choose(drop, kind));
  }

  /**
   * The picker closed: unless a kind was chosen, the line keeps its free end where it was dropped
   * and is selected (ADR-0089).
   */
  closed(drop: LineDrop): Promise<void> {
    if (this.#open !== drop) return Promise.resolve();
    this.#open = null;
    return this.keepFree(drop);
  }

  /**
   * Adds the block chosen for the line and the connector to it, as one change, then selects the
   * block and opens it for editing. When the start block went meanwhile, nothing is added and the
   * person is told.
   */
  async choose(drop: LineDrop, kind: BlockKind): Promise<void> {
    if (this.#open !== drop) return;
    this.#open = null;
    const host = this.#host;
    const start = host.block(drop.from);
    if (start === undefined) {
      host.endDroppedLine();
      host.say(failure(START_GONE));
      return;
    }
    const ids = { block: host.newId("b"), connector: host.newId("c") };
    const made = droppedBlockCalls(drop, kind, start, host.blocks(), ids);
    const done = made.calls.length > 0 && await host.run(made.calls);
    host.endDroppedLine();
    if (!done) return;
    host.select([made.block]);
    host.editAdded(made.block, kind);
  }

  /**
   * Draws a dropped line with its free end where it fell, and selects it alone.
   */
  async keepFree(drop: LineDrop): Promise<void> {
    const host = this.#host;
    const id = host.newId("c");
    const done = await host.run(freeLineCalls(drop, id));
    host.endDroppedLine();
    // The keyboard goes back to the board, so Delete or Ctrl+Z acts on the kept line.
    host.focusBoard();
    if (!done) return;
    host.select([]);
    host.selectConnectors([id]);
  }
}
