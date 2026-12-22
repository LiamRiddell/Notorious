/**
 * @module
 * What the note's own menu rows read from and do on the board's scene: Copy as Markdown (#1840)
 * and Fit height to content (#3281, ADR-0087). The board controller holds one, so the controller
 * stays small and the rows reach the scene through it.
 */
import { type FitPlan, fitPlanOf, type Reshape } from "@notorious/canvas";
import type { BoardScene } from "@notorious/canvas";
import { blockDefinition, cardMarkdown } from "@notorious/model/blocks";

/**
 * The note rows' reach into the scene.
 */
export class NoteActions {
  readonly #scene: () => BoardScene | null;
  readonly #run: (changes: readonly Reshape[]) => Promise<boolean>;

  /**
   * `scene` is the board's scene now, or null before it is made; `run` stores reshapes as one
   * change, the way a drag's resize lands.
   */
  constructor(
    scene: () => BoardScene | null,
    run: (changes: readonly Reshape[]) => Promise<boolean>,
  ) {
    this.#scene = scene;
    this.#run = run;
  }

  /**
   * Block `id`'s Markdown as the export writes a card, with the Solve results the board shows
   * (Copy as Markdown, #1840): for a kind that Solve works out (the note), null for any other.
   */
  markdown(id: string): string | null {
    const scene = this.#scene();
    const block = scene?.block(id);
    if (scene === null || block === undefined) return null;
    if (blockDefinition(block.kind)?.solve !== true) return null;
    return cardMarkdown(block, scene.solved(id).results);
  }

  /**
   * What storing each of `ids` at the height its card measured changes, and what it leaves alone.
   */
  fitPlan(ids: readonly string[]): FitPlan {
    const scene = this.#scene();
    if (scene === null) {
      return { changes: [], readOnly: false, locked: 0, held: 0, folded: 0, unmeasured: 0 };
    }
    return fitPlanOf(scene, ids);
  }

  /**
   * Stores `changes` as one change, one undo step.
   */
  fit(changes: readonly Reshape[]): Promise<boolean> {
    return this.#run(changes);
  }
}
