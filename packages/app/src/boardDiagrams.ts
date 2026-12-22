/**
 * @module
 * The drawings a board's Mermaid diagrams show (#1263, ADR-0334). A diagram holds only its
 * source; the first time a board shows a source in a theme, the page asks the diagram interface
 * (`DiagramRenderer`) for its drawing, decodes it as a picture (a `blob:` address for the
 * close-up card, a copy at most 512 pixels long for the canvas, and the decoded image a picture
 * of the board draws crisp at any scale), and every diagram showing that source then carries the
 * same look (`ScenePicture`). Drawings are made one at a time with a moment between them, since
 * Mermaid lays text out on the page's own thread, and only for a source and theme not drawn
 * before; the last MAX_DRAWINGS are kept. A source Mermaid cannot draw shows its words and line.
 * Closing the board lets every address and copy go.
 *
 * As a source is typed (#1412) the board keeps each diagram's last good drawing on show while its
 * new source is drawn, and while the new source cannot be drawn, with the problem beside it, so a
 * line half typed never empties the diagram. A diagram edited on this page is held: the editor
 * draws its source as it is typed (`drawing`) and the board starts no drawing of its own for the
 * text the edit sends. A drawing the board asked for is passed over when its turn comes and no
 * diagram shows its source any more, so someone else's typing is drawn only where it rests.
 *
 * ```mermaid
 * flowchart LR
 *   BLOCK["Diagram block: its text"] --> LOOK["look(source, theme)"]
 *   LOOK -->|"first time"| QUEUE["One at a time,<br/>a moment between"]
 *   QUEUE --> RENDERER["DiagramRenderer.draw"]
 *   RENDERER -->|"SVG"| DECODE["blob: address, 512 px copy,<br/>decoded image"]
 *   RENDERER -->|"problem"| FAILED["failed look: words and line"]
 *   DECODE --> READY["ready look"] --> SCENE["Scene and card"]
 * ```
 */
import {
  LOADING_PICTURE,
  type PaintedPicture,
  type PictureBitmap,
  type SceneBlock,
  type ScenePicture,
} from "@notorious/canvas";
import type { DiagramOutcome, DiagramRenderer, DiagramTheme } from "@notorious/diagrams";
import { diagramProblem } from "@notorious/diagrams";
import { blockDefinition } from "@notorious/model/blocks";
import { ignoreExpected, IOError } from "@notorious/validation/errors";
import type { DiagramDrawings } from "./diagramDrawings.ts";

/**
 * A drawing decoded as a picture: the canvas's copy, the address the card shows it from, the
 * decoded image a picture of the board draws, and its natural size.
 */
export interface DecodedDiagram {
  readonly bitmap: PictureBitmap;
  readonly url: string;
  readonly image: CanvasImageSource;
  readonly width: number;
  readonly height: number;
}

/**
 * Decodes a drawing's SVG of a natural size, or throws when the webview cannot show it.
 */
export type DiagramDecoder = (
  svg: string,
  width: number,
  height: number,
) => Promise<DecodedDiagram>;

/**
 * What the directory is given: the renderer, how to decode and let go of a drawing, the theme on
 * screen, who to tell when a source's look changed, and how to wait a moment between drawings.
 */
export interface DiagramDirectoryOptions {
  readonly renderer: DiagramRenderer;
  readonly decode: DiagramDecoder;
  readonly release: (decoded: DecodedDiagram) => void;
  readonly theme: () => DiagramTheme;
  readonly changed: (source: string) => void;
  readonly pause?: () => Promise<void>;
}

/**
 * How many drawings are kept, each a source in a theme; the oldest past it is let go.
 */
export const MAX_DRAWINGS = 200;

/**
 * What the words of a drawing the webview could not show say.
 */
export const UNSHOWN_DRAWING = "The drawing could not be shown";

/**
 * One drawing: its outcome, its decoded picture when it has one, and its look.
 */
interface Drawing {
  readonly outcome: DiagramOutcome;
  readonly decoded: DecodedDiagram | null;
  readonly look: ScenePicture;
}

/**
 * Whether a block's kind is drawn from its source, by its definition, never its name.
 */
export function showsDiagram(block: Pick<SceneBlock, "kind">): boolean {
  return blockDefinition(block.kind)?.fields.diagram === true;
}

/**
 * The key a drawing is kept under: its theme and its source.
 */
function keyOf(source: string, theme: DiagramTheme): string {
  return `${theme}\u0000${source}`;
}

/**
 * The drawings of one board's diagrams, by source and theme.
 */
export class DiagramDirectory {
  readonly #options: DiagramDirectoryOptions;
  readonly #drawings = new Map<string, Promise<Drawing | null>>();
  readonly #looks = new Map<string, ScenePicture>();
  readonly #done = new Map<string, Drawing>();
  /**
   * The diagrams showing each source, noted as blocks go through `decorate`, so a drawing that is
   * made finds its blocks without a walk over the board.
   */
  readonly #showing = new Map<string, Set<string>>();
  /**
   * The source each diagram was last noted showing, so a diagram whose source changed leaves the
   * set of the one it showed before.
   */
  readonly #sourceOf = new Map<string, string>();
  /**
   * Each diagram's last drawing that was made (#1412), shown while its source now is being drawn
   * or cannot be drawn, so the board never loses a diagram to a line half typed.
   */
  readonly #lastGood = new Map<string, ScenePicture>();
  /**
   * The look of a diagram whose source cannot be drawn now: its last good drawing with the
   * problem, kept per diagram so it is the same object while neither changes.
   */
  readonly #stale = new Map<
    string,
    { readonly good: ScenePicture; readonly problem: ProblemLook; readonly look: ScenePicture }
  >();
  /**
   * The diagrams being edited on this page (#1412): their source is drawn by the editor as it is
   * typed, so the board starts no drawing of its own for the text the edit sends.
   */
  readonly #held = new Set<string>();
  /**
   * The drawings someone is waiting on through `drawing`, which are made even when no diagram on
   * the board shows their source any more.
   */
  readonly #asked = new Map<string, number>();
  #chain: Promise<unknown> = Promise.resolve();
  #closed = false;

  constructor(options: DiagramDirectoryOptions) {
    this.#options = options;
  }

  /**
   * The look of `source`'s drawing in the theme on screen now, the same object while nothing
   * about it changes. The first ask starts drawing it.
   */
  look(source: string): ScenePicture {
    const key = keyOf(source, this.#options.theme());
    const known = this.#looks.get(key);
    if (known !== undefined) return known;
    this.#looks.set(key, LOADING_PICTURE);
    void this.#drawingOf(source, this.#options.theme(), true);
    return LOADING_PICTURE;
  }

  /**
   * The drawing of `source` in `theme`, made when it is not yet: its SVG and size, or the problem
   * with the source. For a picture or a file asked for in a theme other than the screen's, and
   * for the editor's own drawing as the source is typed (#1412).
   */
  async drawing(source: string, theme: DiagramTheme): Promise<DiagramOutcome> {
    const key = keyOf(source, theme);
    this.#asked.set(key, (this.#asked.get(key) ?? 0) + 1);
    try {
      const made = await this.#drawingOf(source, theme, false);
      // A drawing the board passed over just before it was asked for is made now.
      return (made ?? await this.#drawingOf(source, theme, false) ?? NOT_DRAWN).outcome;
    } finally {
      const left = (this.#asked.get(key) ?? 1) - 1;
      if (left > 0) this.#asked.set(key, left);
      else this.#asked.delete(key);
    }
  }

  /**
   * The decoded drawing of `source` in `theme` when it is made, for a picture of the board or the
   * editor to draw; null while it is not.
   */
  decoded(source: string, theme: DiagramTheme): DecodedDiagram | null {
    return this.#done.get(keyOf(source, theme))?.decoded ?? null;
  }

  /**
   * What a picture of the board paints `block` with (#1263): its drawing decoded in `theme`, else
   * in `shown`, the screen's; null for a block that is no diagram, or before either is made.
   */
  pictureOf(block: SceneBlock, theme: DiagramTheme, shown: DiagramTheme): PaintedPicture | null {
    if (!showsDiagram(block)) return null;
    const decoded = this.decoded(block.text, theme) ?? this.decoded(block.text, shown);
    return decoded === null
      ? null
      : { image: decoded.image, width: decoded.width, height: decoded.height };
  }

  /**
   * The blocks with each diagram's look on it; every other block, and the list itself when it
   * holds no diagram, as it is.
   */
  decorate<Block extends SceneBlock>(blocks: readonly Block[]): readonly Block[] {
    if (!blocks.some(showsDiagram)) return blocks;
    return blocks.map((block) => {
      if (!showsDiagram(block)) return block;
      this.#note(block.text, block.id);
      return { ...block, picture: this.#shown(block) };
    });
  }

  /**
   * Holds diagram `id` while it is edited on this page (#1412): the board starts no drawing for
   * the text the edit sends, and shows the diagram's last drawing until the editor's drawing of
   * the same text is made. Answers the function that lets it go, which draws the diagram's text
   * as the board holds it then.
   */
  hold(id: string): () => void {
    this.#held.add(id);
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      this.#held.delete(id);
      const source = this.#sourceOf.get(id);
      if (source !== undefined && !this.#closed) this.#options.changed(source);
    };
  }

  /**
   * The diagrams showing `sources` whose look is no longer the one they carry, each with its look
   * now, found through the blocks noted for each source and `blockOf`; an id whose block is gone,
   * or shows another source now, is dropped.
   */
  repicturedFor(
    sources: Iterable<string>,
    blockOf: (id: string) => SceneBlock | undefined,
  ): SceneBlock[] {
    const found: SceneBlock[] = [];
    for (const source of sources) {
      const ids = this.#showing.get(source);
      if (ids === undefined) continue;
      for (const id of ids) {
        const block = blockOf(id);
        if (block === undefined || !showsDiagram(block) || block.text !== source) {
          ids.delete(id);
          if (block === undefined || !showsDiagram(block)) this.#forget(id);
          continue;
        }
        const look = this.#shown(block);
        if (look !== block.picture) found.push({ ...block, picture: look });
      }
      if (ids.size === 0) this.#showing.delete(source);
    }
    return found;
  }

  /**
   * Every source a diagram on the board shows, to draw again in a new theme.
   */
  sources(): string[] {
    return [...this.#showing.keys()];
  }

  /**
   * Lets every drawing's address and copy go and draws no more; the board is closed.
   */
  close(): void {
    this.#closed = true;
    this.#showing.clear();
    this.#sourceOf.clear();
    this.#lastGood.clear();
    this.#stale.clear();
    this.#held.clear();
    for (const drawing of this.#done.values()) {
      if (drawing.decoded !== null) this.#options.release(drawing.decoded);
    }
    this.#done.clear();
    this.#looks.clear();
    this.#drawings.clear();
  }

  /**
   * What diagram `block` shows: its source's drawing when it is made; while that is being made,
   * its last good drawing; when its source cannot be drawn, the last good drawing with the
   * problem (#1412), or the problem alone for a diagram never drawn. A held diagram starts no
   * drawing of its own.
   */
  #shown(block: SceneBlock): ScenePicture {
    const look = this.#held.has(block.id)
      ? this.#looks.get(keyOf(block.text, this.#options.theme())) ?? LOADING_PICTURE
      : this.look(block.text);
    if (look.state === "ready") {
      this.#lastGood.set(block.id, look);
      return look;
    }
    const good = this.#lastGood.get(block.id);
    if (good === undefined) return look;
    if (look.state !== "failed" || look.problem === undefined) return good;
    const stale = this.#stale.get(block.id);
    if (stale?.good === good && stale.problem === look.problem) return stale.look;
    const made: ScenePicture = Object.freeze({ ...good, problem: look.problem });
    this.#stale.set(block.id, { good, problem: look.problem, look: made });
    return made;
  }

  /**
   * Notes that block `id` shows `source`, taking it out of the set of the source it showed before.
   */
  #note(source: string, id: string): void {
    const before = this.#sourceOf.get(id);
    if (before !== undefined && before !== source) {
      const ids = this.#showing.get(before);
      ids?.delete(id);
      if (ids?.size === 0) this.#showing.delete(before);
    }
    this.#sourceOf.set(id, source);
    const ids = this.#showing.get(source);
    if (ids === undefined) this.#showing.set(source, new Set([id]));
    else ids.add(id);
  }

  /**
   * Forgets everything kept for diagram `id`, which is gone from the board.
   */
  #forget(id: string): void {
    this.#sourceOf.delete(id);
    this.#lastGood.delete(id);
    this.#stale.delete(id);
  }

  /**
   * The drawing of `source` in `theme`, started once and after every drawing asked for before it.
   * One the board asked for (`skippable`) is passed over when its turn comes and neither a
   * diagram shows its source nor anyone waits on it, so text typed elsewhere and gone by the time
   * it would be drawn costs nothing (#1412); it answers null, and is forgotten.
   */
  #drawingOf(source: string, theme: DiagramTheme, skippable: boolean): Promise<Drawing | null> {
    const key = keyOf(source, theme);
    const known = this.#drawings.get(key);
    if (known !== undefined) return known;
    const started = this.#chain.then(async () => {
      await this.#options.pause?.();
      if (skippable && !this.#wanted(key, source)) return null;
      return await this.#make(source, theme);
    });
    // The next drawing waits for this one however it ends; its caller hears how it ended.
    this.#chain = Promise.allSettled([started]);
    this.#drawings.set(key, started);
    void started.then((drawing) => this.#keep(key, source, drawing));
    return started;
  }

  /**
   * Whether a drawing is still wanted when its turn comes: someone waits on it, or a diagram on
   * the board shows its source.
   */
  #wanted(key: string, source: string): boolean {
    return this.#asked.has(key) || this.#showing.has(source);
  }

  /**
   * Draws and decodes one drawing; a library that cannot run and a drawing the webview cannot
   * show each become a failed look with their words.
   */
  async #make(source: string, theme: DiagramTheme): Promise<Drawing> {
    let outcome: DiagramOutcome;
    try {
      outcome = await this.#options.renderer.draw({ source, theme });
    } catch (error) {
      // The library did not load: said on the card, and tried again when the source changes.
      ignoreExpected(error, IOError);
      outcome = { ok: false, problem: diagramProblem("The diagram library could not be loaded") };
    }
    if (!outcome.ok) return failed(outcome);
    const diagram = outcome.diagram;
    try {
      const decoded = await this.#options.decode(diagram.svg, diagram.width, diagram.height);
      const look: ScenePicture = {
        state: "ready",
        bitmap: decoded.bitmap,
        url: decoded.url,
        color: null,
      };
      return { outcome, decoded, look };
    } catch (error) {
      ignoreExpected(error, DOMException);
      return failed({ ok: false, problem: diagramProblem(UNSHOWN_DRAWING) });
    }
  }

  /**
   * Keeps a drawing that is made and tells the board, letting the oldest past MAX_DRAWINGS go; a
   * board closed while it was drawn keeps nothing, and one passed over is forgotten, so the next
   * ask starts it again.
   */
  #keep(key: string, source: string, drawing: Drawing | null): void {
    if (drawing === null) {
      this.#drawings.delete(key);
      if (this.#looks.get(key) === LOADING_PICTURE) this.#looks.delete(key);
      return;
    }
    if (this.#closed) {
      if (drawing.decoded !== null) this.#options.release(drawing.decoded);
      return;
    }
    this.#done.set(key, drawing);
    const look = Object.freeze(drawing.look);
    this.#looks.set(key, look);
    // Each diagram showing the source has a good drawing now, whether or not the scene has
    // drawn it yet.
    if (look.state === "ready" && key === keyOf(source, this.#options.theme())) {
      for (const id of this.#showing.get(source) ?? []) this.#lastGood.set(id, look);
    }
    this.#letOldestGo();
    this.#options.changed(source);
  }

  /**
   * Lets the oldest drawings go past MAX_DRAWINGS, passing over every one a diagram on the board
   * shows in the theme on screen, whose copy the scene may be drawing, and every diagram's last
   * good drawing, which it shows while its source cannot be drawn.
   */
  #letOldestGo(): void {
    const shown = new Set(
      [...this.#showing.keys()].map((source) => keyOf(source, this.#options.theme())),
    );
    const kept = new Set(this.#lastGood.values());
    for (const key of [...this.#done.keys()]) {
      if (this.#done.size <= MAX_DRAWINGS) return;
      const look = this.#looks.get(key);
      if (shown.has(key) || (look !== undefined && kept.has(look))) continue;
      const gone = this.#done.get(key);
      if (gone !== undefined && gone.decoded !== null) this.#options.release(gone.decoded);
      this.#done.delete(key);
      this.#looks.delete(key);
      this.#drawings.delete(key);
    }
  }
}

/**
 * A drawing that was not made: the failed look with the problem's words and line.
 */
function failed(outcome: Extract<DiagramOutcome, { ok: false }>): Drawing {
  return {
    outcome,
    decoded: null,
    look: { ...LOADING_PICTURE, state: "failed", problem: outcome.problem },
  };
}

/**
 * The problem a look carries, as the canvas names it.
 */
type ProblemLook = NonNullable<ScenePicture["problem"]>;

/**
 * What a drawing someone waits on answers when the board passed it over twice as it was asked
 * for, which only a board closing meanwhile does.
 */
const NOT_DRAWN: Drawing = failed({
  ok: false,
  problem: diagramProblem("The diagram was not drawn"),
});

/**
 * The drawings a Mermaid diagram's editor asks `directory` for (#1412), in the theme `theme`
 * answers: the page's own address of a drawing and its size, or the problem with the source. A
 * drawing the webview could not show is said as one.
 */
export function drawingsFor(
  directory: DiagramDirectory,
  theme: () => DiagramTheme,
): DiagramDrawings {
  return {
    draw: async (source) => {
      const shown = theme();
      const outcome = await directory.drawing(source, shown);
      if (!outcome.ok) return { ok: false, problem: outcome.problem };
      const decoded = directory.decoded(source, shown);
      if (decoded === null) return { ok: false, problem: diagramProblem(UNSHOWN_DRAWING) };
      return { ok: true, url: decoded.url, width: decoded.width, height: decoded.height };
    },
    hold: (id) => directory.hold(id),
  };
}
