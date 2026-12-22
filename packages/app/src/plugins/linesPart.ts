/**
 * @module
 * The line's editing view a plugin hands the page (ADR-0397): the selected lines' toolbar sections
 * and right-click rows, the blocks a moved block is joined to when Connect blocks brought close is
 * on, the label typed where it sits on a line, and the picker a line dropped on the empty board
 * opens. The connectors plugin hands it in as `PagePlugin.lines`; the shared readers ask for it
 * only while that plugin is on (`shownLines`), so with the plugin off a stored line is drawn and
 * routed as before (ADR-0393) and nothing on it can be edited: no toolbar, no menu rows, no label
 * editor and no picker.
 *
 * The contract the board and the part share is the core's: a dropped line (`LineDrop`), what the
 * picker and the label editor need of the board (`LineDropHost`, `LabelEditHost`), the drawn label
 * the scene hands back (`LabelEditor`) and why an edit ended (`LabelLeave`). The canvas's gestures
 * (the line tool, connection dots, dragging ends, bends and labels) stay the core's and name the
 * plugin's commands, which the registry refuses by name while the plugin is off.
 *
 * ```mermaid
 * flowchart LR
 *   PLUGIN["PagePlugin.lines"] -->|"shownLines, while on"| OFFERS["ConnectorOffers: toolbar"]
 *   PLUGIN -->|"shownLines, while on"| MENU["connectorMenu: rows"]
 *   PLUGIN -->|"shownLines, while on"| NEAR["A drag's end: nearCalls"]
 *   PLUGIN -->|"makeLabelEdits, gated"| LABEL["BoardController: label editor"]
 *   PLUGIN -->|"makeLineDrops, gated"| DROP["BoardController: dropped line picker"]
 * ```
 */
import type { BoardMessage } from "../boardMessage.ts";
import type { Point, SceneBlock, SceneConnector } from "@notorious/canvas";
import type { BlockKind, ConnectorAnchor } from "@notorious/model/blocks";
import type { ConnectorStyle } from "@notorious/protocol";
import type { MenuRow, ToolbarSection } from "../blocks/shared/contract.ts";
import type { KeptSendHost } from "../editing/keptSend.ts";
import type { CommandCall } from "../edits.ts";
import type { MenuEntry } from "../overlays.tsx";

/**
 * A line drawn from block `from`, leaving it at `fromAnchor`, dropped on the empty board at
 * `point` (board units).
 */
export interface LineDrop {
  readonly from: string;
  readonly fromAnchor: ConnectorAnchor;
  readonly point: Point;
  /**
   * The style the line was drawn in, a line tool preset's (#73); as `board.connector.add` makes
   * it when left out.
   */
  readonly style?: ConnectorStyle;
}

/**
 * What the drop picker needs of the board it works on: the board controller's, or the Storybook
 * harness's over its fake board.
 */
export interface LineDropHost {
  block(id: string): SceneBlock | undefined;
  blocks(): readonly SceneBlock[];
  /**
   * Runs commands as one change; false when it was refused, which the host has already said.
   */
  run(calls: readonly CommandCall[]): Promise<boolean>;
  /**
   * Stops drawing the dropped line, once what replaces it is on the board or it is gone.
   */
  endDroppedLine(): void;
  select(ids: readonly string[]): void;
  selectConnectors(ids: readonly string[]): void;
  /**
   * Opens a block just added for editing, as an add tool's block opens.
   */
  editAdded(id: string, kind: BlockKind): void;
  say(message: BoardMessage): void;
  /**
   * Gives the keyboard back to the board, once a dismissed picker has kept the line.
   */
  focusBoard(): void;
  /**
   * Opens the picker at a point in the window; the host calls `closed` however it closes.
   */
  pick(at: Point, drop: LineDrop): void;
  /**
   * A new block's or connector's id.
   */
  newId(letter: "b" | "c"): string;
}

/**
 * The picker of one open board for a line dropped on the empty board (#118).
 */
export interface LineDrops {
  /**
   * A line was dropped at `drop.point`, released at `at` in the window: the picker opens there.
   */
  dropped(drop: LineDrop, at: Point): void;
  /**
   * The picker's rows: the kinds the line can end on, the start block's first.
   */
  entries(drop: LineDrop): MenuEntry[];
  /**
   * The picker closed: unless a kind was chosen, the line keeps its free end where it was dropped.
   */
  closed(drop: LineDrop): Promise<void>;
  /**
   * Draws a dropped line with its free end where it fell, with no picker to offer.
   */
  keepFree(drop: LineDrop): Promise<void>;
}

/**
 * The editor the scene hands back: the drawn label's element, typed into in place.
 */
export interface LabelEditor {
  textContent: string | null;
  focus(options?: { preventScroll?: boolean }): void;
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
  contains(node: Node | null): boolean;
}

/**
 * What the label edit needs from the board: what its kept sends need (`run` answers the board's
 * answer without showing it), and the label editor.
 */
export interface LabelEditHost extends KeptSendHost {
  /**
   * Opens a connector's label for typing in place, or a new one at `position` when `label` is
   * null; null for a connector that is not drawn.
   */
  open(connector: string, label: string | null, position: number): LabelEditor | null;
  /**
   * Ends the edit in place; the label is drawn again as the board holds it.
   */
  close(): void;
  /**
   * The labels a connector has now, or undefined for no such connector.
   */
  labels(connector: string): readonly { readonly id: string; readonly text: string }[] | undefined;
  /**
   * Ends any edit of a block, so only one edit is ever open.
   */
  leaveBlockEdit(): void;
  /**
   * Puts the keyboard back on the board.
   */
  focusBoard(): void;
  /**
   * Places the caret in the editor nearest a board point, or at the end with none.
   */
  caret(editor: LabelEditor, at: { readonly x: number; readonly y: number } | null): void;
  newLabelId(): string;
}

/**
 * Why a label edit ended.
 */
export type LabelLeave = "enter" | "escape" | "press-away" | "switch" | "close" | "removed";

/**
 * The label edit of one open board (#67), at most one label open at a time.
 */
export interface LabelEdits {
  /**
   * Opens label `label` of `connector` for typing where it sits, or a new label at `position`
   * when it is null, with the caret nearest `at`. False when nothing opened.
   */
  enter(
    connector: string,
    label: string | null,
    position: number,
    at?: { readonly x: number; readonly y: number } | null,
  ): boolean;
  /**
   * Ends the open edit for `reason`, sending its text unless the line is gone.
   */
  leave(reason: LabelLeave): void;
  /**
   * A change arrived: kept labels go again, and an edit whose line went ends.
   */
  patched(): void;
  /**
   * Resolves once every label an edit ended with is taken, refused or taken back.
   */
  settled(): Promise<void>;
}

/**
 * The line's editing view a plugin hands the page.
 */
export interface LinesPart {
  /**
   * The sections a selection of lines offers in the context toolbar (#62).
   */
  readonly toolbar: readonly ToolbarSection[];
  /**
   * The most its context toolbar is wide at 100%, in pixels: the reference whiteboard's bar for the
   * kind plus at most 10% (#1794). The bar moves its least wanted sections into More until it fits,
   * so every control stays a command; left out, the bar is held only by the room it has.
   */
  readonly toolbarWidth?: number;
  /**
   * The right-click rows of the lines selected (none locked), in their sections, with `deleteRow`
   * last; Delete alone with no line given (#31).
   */
  menu(
    connectors: readonly SceneConnector[],
    deleteRow: MenuRow,
  ): readonly (readonly MenuRow[])[];
  /**
   * The call that joins the blocks a drag moved to their nearest blocks, or none (#508).
   */
  nearCalls(
    moved: readonly { readonly id: string }[],
    blocks: readonly SceneBlock[],
  ): CommandCall[];
  /**
   * Makes the label edit of one open board.
   */
  labelEdits(host: LabelEditHost): LabelEdits;
  /**
   * Makes the dropped line's picker of one open board.
   */
  lineDrops(host: LineDropHost): LineDrops;
}

/**
 * Nothing to do.
 */
const NOTHING = (): void => {};

/**
 * The label edit of a board whose lines no plugin edits: nothing opens.
 */
export const NO_LABEL_EDITS: LabelEdits = Object.freeze({
  enter: () => false,
  leave: NOTHING,
  patched: NOTHING,
  settled: () => Promise.resolve(),
});

/**
 * The picker of a board whose lines no plugin edits: a dropped line is not kept, since nothing
 * may add it, and is no longer drawn.
 */
export function noLineDrops(host: Pick<LineDropHost, "endDroppedLine">): LineDrops {
  const end = (): Promise<void> => {
    host.endDroppedLine();
    return Promise.resolve();
  };
  return Object.freeze({
    dropped: () => void end(),
    entries: () => [],
    closed: end,
    keepFree: end,
  });
}

/**
 * `edits` as the board holds them while their plugin's switch can change: nothing opens while
 * `isOn` says the plugin is off, and an edit that ended still sends what it left.
 */
export function gatedLabelEdits(edits: LabelEdits, isOn: () => boolean): LabelEdits {
  return Object.freeze({
    enter: (...input: Parameters<LabelEdits["enter"]>) => isOn() && edits.enter(...input),
    leave: (reason: LabelLeave) => edits.leave(reason),
    patched: () => edits.patched(),
    settled: () => edits.settled(),
  });
}

/**
 * `drops` as the board holds them while their plugin's switch can change: a line dropped while
 * the plugin is off goes as `off` takes it, and a picker already open settles as before.
 */
export function gatedLineDrops(drops: LineDrops, off: LineDrops, isOn: () => boolean): LineDrops {
  return Object.freeze({
    dropped: (drop: LineDrop, at: Point) =>
      isOn() ? drops.dropped(drop, at) : off.dropped(drop, at),
    entries: (drop: LineDrop) => isOn() ? drops.entries(drop) : [],
    closed: (drop: LineDrop) => drops.closed(drop),
    keepFree: (drop: LineDrop) => isOn() ? drops.keepFree(drop) : off.keepFree(drop),
  });
}
