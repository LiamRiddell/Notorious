/**
 * @module
 * The two kinds of party the board shows besides its blocks: whoever holds a lock on a block, and
 * another person or agent with a cursor, plus the options and plain types of the scene. Plain data
 * the page hands the scene; split from `scene.ts` to keep that file inside its size ceiling.
 */
import type { BlockDefinition } from "@notorious/model/blocks";
import type { BlockDrawing } from "./blocks/drawing.ts";
import type { BlockRules } from "./blocks/rules.ts";
import type { Point } from "./camera.ts";
import type { PreviewPainter } from "./previewTextures.ts";

/**
 * Who holds a lock on a block.
 */
export interface SceneLock {
  readonly block: string;
  readonly holder: {
    readonly session: string;
    readonly name: string;
    /**
     * Whether the holder is a person or an agent, when the board says; an agent's lock can be
     * broken by a person (#143).
     */
    readonly kind?: "person" | "agent";
  };
}

/**
 * Another person or agent on the board, and where they point.
 */
export interface ScenePeer {
  readonly session: string;
  readonly name: string;
  /**
   * Whether they are a person or an agent: an agent's cursor is drawn as an outline (#147).
   */
  readonly kind?: "person" | "agent";
  readonly cursor: Point | null;
  /**
   * Whether the cursor is drawn faint: an agent's while the person hides cursors (#154).
   */
  readonly dimmed?: boolean;
  /**
   * The short message shown next to their cursor now (#985); none when absent.
   */
  readonly chat?: string;
  /**
   * The blocks they have selected, outlined in their color (#84); none when absent.
   */
  readonly selection?: readonly string[];
}

/**
 * What a scene may be given beyond its host: how each kind is drawn and defined. The registries
 * by default; tests inject a kind of their own.
 */
export interface SceneOptions {
  readonly drawings?: (kind: unknown) => BlockDrawing;
  readonly definitions?: (kind: unknown) => BlockDefinition | undefined;
  /**
   * Paints a board link's preview into a texture (previewTextures.ts); a test gives its own.
   */
  readonly painter?: PreviewPainter;
}

/**
 * One kind as the scene resolved it: its drawing and the rules its gestures follow.
 */
export interface KindModule {
  readonly drawing: BlockDrawing;
  readonly rules: BlockRules;
}

/**
 * The furthest any grip reaches past its block's rectangle on each side, in board units.
 */
export type Reach = { above: number; below: number; left: number; right: number };
