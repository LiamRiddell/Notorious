/**
 * @module
 * What the commands do to the rail's layout (#207, ADR-0256): each operation of `railLayout.ts`
 * run on the layout the person has now, kept at once, and answered as null for done or the words
 * of the refusal, which the command raises by name. The board screen and the Storybook harness
 * build the same actions over their own store and storage.
 */
import type { DeviceStorage } from "./deviceStorage.ts";
import {
  defaultLayout,
  LAYOUT_REFUSALS,
  type LayoutResult,
  movedTo,
  moveTool,
  pinTool,
  readLayout,
  reorderTools,
  unpinTool,
  writeLayout,
} from "./railLayout.ts";

/**
 * The rail's layout and the More tools panel, as the page's commands see them.
 */
export interface RailLayoutActions {
  /**
   * The pinned slot ids in the person's order, Select and Hand first.
   */
  readonly pinned: readonly string[];
  /**
   * Whether the More tools panel is open.
   */
  readonly panelOpen: boolean;
  /**
   * Opens or closes the More tools panel.
   */
  setPanelOpen(open: boolean): void;
  /**
   * Each of these answers null when done, or why nothing changed.
   */
  pin(id: unknown): string | null;
  unpin(id: unknown): string | null;
  reorder(ids: unknown): string | null;
  move(id: unknown, step: 1 | -1): string | null;
  /**
   * Puts a tool at a gap of the rail (a drop), counted from the top among all pinned tools.
   */
  moveTo(id: unknown, gap: number): string | null;
  /**
   * Goes back to the default rail.
   */
  reset(): void;
  /**
   * The first tool of the slot at `place` on the rail, counted from 1 at the top in the
   * person's order (the number keys, fiveStars 02), or null when no slot there has a tool.
   */
  toolAt(place: number): string | null;
}

/**
 * Where the actions keep and read the layout.
 */
export interface RailLayoutDeps {
  /**
   * Every slot's id, now.
   */
  slotIds(): readonly string[];
  readonly storage: DeviceStorage | null;
  /**
   * The layout in the board store, or null before it was read.
   */
  layout(): readonly string[] | null;
  setLayout(layout: readonly string[]): void;
  panelOpen(): boolean;
  setPanelOpen(open: boolean): void;
  /**
   * The tools a slot picks, first the one its number key picks; none for an unknown slot.
   */
  toolsOf?(id: string): readonly string[];
}

/**
 * The actions over `deps`. The layout is read from the storage the first time it is needed.
 */
export function railLayoutActions(deps: RailLayoutDeps): RailLayoutActions {
  // The layout in the store, else the one kept, read in the first time it is needed.
  const current = (): readonly string[] => {
    const held = deps.layout();
    if (held !== null) return held;
    const read = readLayout(deps.storage, deps.slotIds());
    deps.setLayout(read.layout);
    return read.layout;
  };
  const apply = (result: LayoutResult): string | null => {
    if (!result.ok) return LAYOUT_REFUSALS[result.refusal];
    deps.setLayout(result.layout);
    writeLayout(deps.storage, result.layout);
    return null;
  };
  return {
    get pinned() {
      return current();
    },
    get panelOpen() {
      return deps.panelOpen();
    },
    setPanelOpen: (open) => deps.setPanelOpen(open),
    pin: (id) => apply(pinTool(current(), id, deps.slotIds())),
    unpin: (id) => apply(unpinTool(current(), id)),
    reorder: (ids) => apply(reorderTools(current(), ids, deps.slotIds())),
    move: (id, step) => apply(moveTool(current(), id, step)),
    moveTo: (id, gap) => apply(movedTo(current(), id, gap)),
    toolAt: (place) => {
      if (!Number.isInteger(place) || place < 1) return null;
      const id = current()[place - 1];
      return id === undefined ? null : deps.toolsOf?.(id)[0] ?? null;
    },
    reset: () => {
      const layout = defaultLayout(deps.slotIds());
      deps.setLayout(layout);
      writeLayout(deps.storage, layout);
    },
  };
}
