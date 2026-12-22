/**
 * @module
 *
 * What the fake board and the scene say to each other: the patch a change sends, the sink that takes it, the events the harness keeps and the limits the core holds.
 */
import {
  type Point,
  type SceneBlock,
  type SceneConnector,
  type SceneLayer,
  type Tool,
} from "@notorious/canvas";
import type { Tag } from "@notorious/protocol";

/**
 * A change sent to the scene, in the shape `BoardScene.apply` takes.
 */
export interface ScenePatch {
  /**
   * The change the patch brings the board to, as the core's patches carry it.
   */
  readonly seq?: number;
  readonly blocks: readonly SceneBlock[];
  readonly removed: readonly string[];
  /**
   * Who removed each removed block, as the core's patches name them.
   */
  readonly removedBy: readonly {
    readonly block: string;
    readonly name: string | null;
    readonly yours: boolean;
  }[];
  readonly connectors: readonly SceneConnector[];
  readonly disconnected: readonly string[];
  /**
   * The board's layers from the bottom up when the change altered them (ADR-0134).
   */
  readonly layers?: readonly SceneLayer[];
  /**
   * The board's tags when the change altered them (ADR-0123).
   */
  readonly tags?: readonly Tag[];
  /**
   * The blocks someone else changed, as the core's patches name them (ADR-0166): a collapsed
   * card among them shows the activity dot. Absent for the person's own change.
   */
  readonly changedByOthers?: readonly string[];
}

/**
 * The name someone else's changes are made under when a play does not give one.
 */
export const REMOTE_WRITER = "Sam";

/**
 * What the fake board needs from the scene: the calls the app's controller makes on it.
 */
export interface SceneSink {
  apply(patch: ScenePatch): void;
  setSelection(ids: readonly string[]): void;
  clearPending(): void;
  /**
   * Says what the line the pen lifted became (#1827), as the controller does: a recognized line
   * fades into its shape, any other goes as its drawing arrives.
   */
  settleInk?(recognized: boolean): void;
  /**
   * Draws a label let go by a drag where the board holds it, as the controller does on a refusal.
   */
  endLabelMove?(): void;
}

/**
 * One thing the scene asked of the board, as the log keeps it.
 */
export type HarnessEvent =
  | { readonly kind: "select"; readonly ids: readonly string[] }
  | { readonly kind: "run"; readonly commands: readonly string[] }
  | {
    readonly kind: "refused";
    readonly command: string;
    readonly reason: string;
  }
  | { readonly kind: "edit"; readonly id: string }
  | { readonly kind: "say"; readonly message: string }
  | {
    readonly kind: "lease";
    readonly id: string;
    readonly phase: "begin" | "end";
  }
  | { readonly kind: "break"; readonly id: string }
  | { readonly kind: "history"; readonly step: "undo" | "redo" }
  | {
    readonly kind: "contextMenu";
    readonly screen: Point;
    readonly id: string | undefined;
  }
  | { readonly kind: "tool"; readonly tool: Tool };

/**
 * The most entries the log keeps; older ones are dropped first.
 */
export const MAX_LOG_ENTRIES = 500;

/**
 * The limits the core's board holds every change to (`@notorious/model`'s `MAX_COORDINATE`,
 * `MAX_SIZE` and `ITEM_ID`), so the fake board refuses what the core refuses. They are copied
 * rather than imported because the model brings the CRDT library into the story bundle; a
 * unit test holds them equal to the model's.
 */
export const CORE_LIMITS = Object.freeze({
  maxCoordinate: 1e9,
  minSize: 1,
  maxSize: 1e6,
  itemId: /^[A-Za-z0-9_-]{1,64}$/,
  maxFrameDepth: 64,
});
