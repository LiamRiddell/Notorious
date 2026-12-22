/**
 * @module
 * The context toolbar's sections for the selection now, kept outside React (#178, #179): the
 * kind instances' version goes up on every patch that touches a selected block, and the edit's
 * phase changes as an edit opens and ends, but most of those leave the bar as it was (a block
 * moved, text typed into it, a key pressed in an open edit). `ComposedToolbar` composes the bar
 * again when either changes and answers the same array while the new composition is the same
 * section by section and control by control (`sameSections`), so `useSyncExternalStore` draws the
 * bar in React only when what it shows or does changed, never once per keystroke.
 *
 * A table's selected cell (#1410) is read the same way: its sections show while one is held.
 *
 * ```mermaid
 * flowchart LR
 *   INSTANCES["KindInstances: version"] --> STORE["ComposedToolbar"]
 *   EDITS["Edit: phase"] --> STORE
 *   CELLS["Table cells: the held cell"] --> STORE
 *   STORE -->|"composeToolbar"| SAME{"sameSections as last?"}
 *   SAME -->|"yes: the same array"| QUIET["No React draw"]
 *   SAME -->|"no: the new array"| BAR["ContextToolbar draws"]
 * ```
 */
import type { Reactor } from "@notorious/protocol";
import type { ToolbarOffer } from "./blocks/kindInstances.ts";
import { kindNoun } from "./blocks/shared/kindNoun.ts";
import { viewOf } from "./blocks/registry.ts";
import { translate } from "./language.ts";
import type { EditedText, SelectedCell } from "./blocks/shared/contract.ts";
import {
  type ComposedSection,
  composeToolbar,
  type HeldNotice,
  heldOut,
  heldReadout,
  sameSections,
  toolbarWidthCap,
} from "./blocks/selectionToolbar.ts";

/**
 * Whether an edit is open, as the toolbar reads it: its `text` sections show only then, reading
 * what the text holds where the person is (#203).
 */
export interface EditWatch {
  subscribe(listener: () => void): () => void;
  readonly phase: string;
  /**
   * What the text being edited holds where the person is, the same object while it holds the
   * same; null with no edit. Left out where no edit's text is read (a test's).
   */
  formats?(): EditedText | null;
  /**
   * Hears `formats` change; left out with it.
   */
  subscribeFormats?(listener: () => void): () => void;
  /**
   * Gives the keyboard back to the field being edited, as it was; false with no edit open.
   */
  refocus?(): boolean;
}

/**
 * Whether an agent or a model is set up, as the toolbar reads it (#107): Ask an agent shows only
 * then.
 */
export interface AgentsWatch {
  subscribe(listener: () => void): () => void;
  ready(): boolean;
}

/**
 * The cell selected inside a table, as the toolbar reads it (#1410): its sections show only
 * while one is held. The table cells (packages/app/src/editing/tableCells.ts) are one.
 */
export interface CellWatch {
  subscribe(listener: () => void): () => void;
  /**
   * The cell held now, the same object while nothing about it changed; null with none.
   */
  current(): {
    readonly table: string;
    readonly cell: { readonly row: string; readonly column: string };
  } | null;
}

/**
 * The parts of the kind instances the bar is composed from.
 */
export interface ToolbarSource {
  subscribe(listener: () => void): () => void;
  /**
   * The instances' version, which goes up whenever their sections or selected blocks change.
   */
  snapshot(): number;
  toolbarOffers(): readonly ToolbarOffer[];
  covers(): boolean;
}

/**
 * Nothing on the bar.
 */
const NONE: readonly ComposedSection[] = Object.freeze([]);

/**
 * Whether the selection is one block whose card's header holds its actions (a link card's, as
 * the reference whiteboard's widget header does), so the floating toolbar shows nothing for it. A
 * block of any other kind, two blocks or a mixed selection keep the bar.
 */
export function headerHoldsToolbar(
  offers: readonly { readonly kind: string; readonly blocks: readonly unknown[] }[],
): boolean {
  const [only, second] = offers;
  if (only === undefined || second !== undefined || only.blocks.length !== 1) return false;
  return viewOf(only.kind)?.card.headerIsToolbar === true;
}

/**
 * Never subscribed: a board with no edit lifecycle yet.
 */
const NO_LISTENING = (): void => {};

/**
 * The bar's name before anything is selected.
 */
export function selectionName(): string {
  return translate("cbr.selection");
}

/**
 * The bar's name for the selection the offers hold (#64), as the reference whiteboard's reads: the one block's or line's
 * noun ("Sticky options", "Line options"), or how many items ("3 items options").
 */
export function toolbarName(offers: readonly ToolbarOffer[]): string {
  let count = 0;
  let only = "";
  for (const offer of offers) {
    const blocks = offer.blocks.length;
    const lines = offer.connectors?.length ?? 0;
    count += blocks + lines;
    if (blocks + lines > 0) {
      only = lines > 0 ? translate("cbr.line") : kindNoun(offer.kind, "title");
    }
  }
  if (count === 0) return selectionName();
  if (count > 1) return translate("cbr.many", { n: count });
  return translate("cbr.name", { noun: only });
}

/**
 * The held cell as the composition reads it: its table, row and column, or null.
 */
export function selectedCell(held: ReturnType<CellWatch["current"]>): SelectedCell | null {
  return held === null ? null : { table: held.table, row: held.cell.row, column: held.cell.column };
}

/**
 * The bar's sections for one board's selection, for `useSyncExternalStore`.
 */
export class ComposedToolbar {
  readonly #source: ToolbarSource;
  readonly #edits: EditWatch | null;
  readonly #lockedBy: (id: string) => string | undefined;
  readonly #self: () => Reactor | null;
  readonly #agents: AgentsWatch | null;
  readonly #cells: CellWatch | null;
  /**
   * The version, edit phase, agent setup and held cell the sections were composed for; null
   * before the first time.
   */
  #composedFor: {
    readonly version: number;
    readonly editing: boolean;
    readonly text: EditedText | null;
    readonly agents: boolean;
    readonly held: ReturnType<CellWatch["current"]>;
  } | null = null;
  #sections: readonly ComposedSection[] = NONE;
  #readout: HeldNotice | null = null;
  #widthCap = Number.POSITIVE_INFINITY;
  #headerHolds = false;
  #name = selectionName();

  constructor(
    source: ToolbarSource,
    edits: EditWatch | null,
    lockedBy: (id: string) => string | undefined,
    self: () => Reactor | null = () => null,
    agents: AgentsWatch | null = null,
    cells: CellWatch | null = null,
  ) {
    this.#agents = agents;
    this.#cells = cells;
    this.#source = source;
    this.#edits = edits;
    this.#lockedBy = lockedBy;
    this.#self = self;
  }

  /**
   * Hears the instances and the edit; answers the function that stops hearing both.
   */
  subscribe = (listener: () => void): () => void => {
    const stopInstances = this.#source.subscribe(listener);
    const stopEdits = this.#edits?.subscribe(listener) ?? NO_LISTENING;
    const stopFormats = this.#edits?.subscribeFormats?.(listener) ?? NO_LISTENING;
    const stopAgents = this.#agents?.subscribe(listener) ?? NO_LISTENING;
    const stopCells = this.#cells?.subscribe(listener) ?? NO_LISTENING;
    return () => {
      stopInstances();
      stopEdits();
      stopFormats();
      stopAgents();
      stopCells();
    };
  };

  /**
   * The sections now: composed again only when the instances' version, the edit's phase, what
   * the edited text holds where the person is or the held cell moved since the last time, and the
   * last array again while the new one is the same.
   */
  sections = (): readonly ComposedSection[] => {
    const version = this.#source.snapshot();
    const editing = this.#edits?.phase === "editing";
    const text = editing ? this.#edits?.formats?.() ?? null : null;
    const agents = this.#agents?.ready() === true;
    const held = this.#cells?.current() ?? null;
    const last = this.#composedFor;
    if (
      last !== null && last.version === version && last.editing === editing &&
      last.text === text && last.agents === agents && last.held === held
    ) {
      return this.#sections;
    }
    this.#composedFor = { version, editing, text, agents, held };
    const offers = this.#source.toolbarOffers();
    this.#headerHolds = headerHoldsToolbar(offers);
    const next = this.#headerHolds ? NONE : composeToolbar(offers, {
      editing,
      text,
      covers: this.#source.covers(),
      lockedBy: this.#lockedBy,
      self: this.#self(),
      agents,
      cell: selectedCell(held),
    });
    if (!sameSections(next, this.#sections)) this.#sections = next;
    this.#name = toolbarName(offers);
    this.#widthCap = toolbarWidthCap(offers);
    const readout = heldReadout(heldOut(offers, this.#lockedBy));
    // The same notice keeps its identity, so the bar is not drawn again for it.
    const same = readout?.text === this.#readout?.text;
    if (!same) this.#readout = readout;
    return this.#sections;
  };

  /**
   * What the bar says over blocks someone else holds (#83), composed with the sections: "Held by
   * Ada", "1 of 3 held by Ada", or null.
   */
  readout = (): HeldNotice | null => {
    this.sections();
    return this.#readout;
  };

  /**
   * The most the bar is wide for the selection now (#1794), composed with the sections:
   * its kind's `toolbarWidth`, or no limit for a selection of several kinds.
   */
  widthCap = (): number => {
    this.sections();
    return this.#widthCap;
  };

  /**
   * Whether the selection's header is its toolbar (a link card's), composed with the sections: the
   * floating bar is not drawn at all then, not even its More, which the header holds.
   */
  headerHolds = (): boolean => {
    this.sections();
    return this.#headerHolds;
  };

  /**
   * What the bar is named for assistive technology (#64): "Sticky options" for one block, "3 items
   * options" for several, composed with the sections.
   */
  name = (): string => {
    this.sections();
    return this.#name;
  };
}
