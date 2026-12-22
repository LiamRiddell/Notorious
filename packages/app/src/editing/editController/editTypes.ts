/**
 * @module
 *
 * The shapes an edit controller works with: what it asks of its host, the phases, the patch and the surface.
 */
import type { BoardMessage } from "../../boardMessage.ts";
import { type MapRelation } from "@notorious/commands";
import { PendingKeys } from "../pendingKeys.ts";
import { type NextStickyDirection } from "@notorious/model/blocks";
import type { ListenedElement, Point, Rect, SceneBlock } from "@notorious/canvas";
import type { CommandCall } from "../../edits.ts";
import type {
  BlockKindView,
  EditOutcome,
  EditRequest,
  EditSession,
  EditTarget,
} from "../../blocks/shared/contract.ts";
import { type Remover } from "../removalMessage.ts";
import { EditLease, type LeaseHost } from "../editLease.ts";
import { SessionLink } from "../sessionLink.ts";
import { type RunOutcome, SessionSender } from "../sessionSender.ts";

/**
 * A message's one action ("Restore", "Edit again").
 */
export interface EditAction {
  readonly label: string;
  run(): void;
}

/**
 * What the board answered to a request to break the agents' locks on a block.
 */
export type BreakOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly message: string };

/**
 * What the controller needs from the board.
 */
export interface EditHost {
  block(id: string): SceneBlock | undefined;
  /**
   * Whether a pointer gesture is under way.
   */
  busy(): boolean;
  lockedBy(id: string): string | undefined;
  /**
   * Runs commands as one change; with a group, as part of that edit.
   */
  run(calls: readonly CommandCall[], group: string | null): Promise<RunOutcome>;
  /**
   * Pins a block's card in the card layer at every zoom and hides the scene's own drawing of
   * it, or unpins with null.
   */
  pin(id: string | null): void;
  selection(): readonly string[];
  select(ids: readonly string[]): void;
  /**
   * Puts the keyboard back on the board, so its shortcuts work again.
   */
  focusBoard(): void;
  say(message: BoardMessage, action?: EditAction): void;
  later(callback: () => void, ms: number): () => void;
  /**
   * Begins, renews or ends the person's editing lock on a block (#143, ADR-0187); left out where
   * there is no board to hold it (some tests), when edits take no lock.
   */
  lease?: LeaseHost["lease"];
  /**
   * Who else holds a lock on a block and whether they are a person or an agent, when the board
   * says (#143); left out where nothing says.
   */
  lockHolder?(
    id: string,
  ): { readonly name: string; readonly kind?: "person" | "agent" } | undefined;
  /**
   * Breaks the agents' locks that stop the person editing a block (#143, ADR-0187); left out
   * where there is no board to ask, when no Break lock is offered.
   */
  breakLock?(id: string): Promise<BreakOutcome>;
  /**
   * Calls `callback` on the next animation frame; left out where none are drawn (tests).
   */
  frame?(callback: () => void): () => void;
  /**
   * A board point in the page's coordinates, or null when the board is not on screen.
   */
  toClient(point: Point): Point | null;
  /**
   * Eases the camera so text of `textSize` board units on block `id` can be read.
   */
  readable(id: string, textSize: number): void;
  /**
   * Pans just enough to keep a rectangle of the page in view.
   */
  reveal(rect: Rect): void;
  /**
   * Lets the wheel and a pinch over an element pan and zoom the board; answers the stop.
   */
  listenToSurface(element: ListenedElement): () => void;
  /**
   * The change the last patch the page applied brought the board to.
   */
  seq(): number;
  /**
   * The size a block's card was drawn at, for a kind whose stored size follows its text; none
   * where nothing draws cards.
   */
  drawnSize?(id: string): { readonly w: number; readonly h: number } | undefined;
  /**
   * Adds the next sticky beside sticky `id`, as Tab while typing in it asks (#205), selects it
   * and opens it for typing; left out where nothing adds one.
   */
  addNext?(id: string, direction: NextStickyDirection): void;
  /**
   * The block's parent in a mind map, the block a line into it comes from (#166), or null; none
   * where nothing reads lines.
   */
  mapParent?(id: string): string | null;
  /**
   * Adds a mind map child or sibling to block `id`, as Tab or Enter while typing in it asks
   * (#166), selects it and opens it for typing; left out where nothing adds one.
   */
  addMapNode?(id: string, relation: MapRelation): void;
}

/**
 * The kind instances' part in editing.
 */
export interface EditInstances {
  flush(): void;
  editStart(session: EditSession): void;
  editEnd(session: EditSession, outcome: EditOutcome): void;
}

/**
 * A patch as the controller reads it: the change it brought, the blocks it changed, those it
 * removed and who removed them.
 */
export interface EditPatch {
  readonly seq?: number;
  readonly blocks: readonly { readonly id: string }[];
  readonly removed: readonly string[];
  readonly removedBy?: readonly Remover[];
  /**
   * True for a whole board read afresh: its change numbers may start again (its worker was
   * restarted), so `seq` is where they stand now, even below a change the edit made (#812).
   */
  readonly loaded?: boolean;
}

/**
 * The edit on screen: its session and the link its editor talks to.
 */
export interface OpenEdit {
  readonly session: EditSession;
  readonly link: SessionLink;
}

/**
 * Where an edit is in its lifecycle.
 */
export type EditPhase = "idle" | "opening" | "editing";

/**
 * The edit open now, with what it needs while it lasts.
 */
export interface Running {
  readonly edit: OpenEdit;
  readonly sender: SessionSender;
  readonly view: BlockKindView;
  block: SceneBlock;
  stop: () => void;
  /**
   * The edit's lease on its block, or null where the host takes none.
   */
  lease: EditLease | null;
}

/**
 * An edit waiting for its block to arrive.
 */
export interface Opening {
  readonly target: EditTarget;
  readonly request: EditRequest;
  readonly stop: () => void;
  readonly typed: PendingKeys;
}

/**
 * The element an edit draws in, as the controller uses it: the board's wheel and pinch listen to
 * it, a press on it keeps the keyboard in the edit, and a press inside it is the edit's. A page
 * element is one; a test hands a plain event target with the same parts.
 */
export type EditSurface = ListenedElement & {
  addEventListener(name: "pointerdown", listener: (event: Event) => void): void;
  removeEventListener(name: "pointerdown", listener: (event: Event) => void): void;
  contains(node: Node): boolean;
};
