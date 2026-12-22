/**
 * @module
 * Buried connectors on the Pixi layer below the card level (#187, ADR-0125). Most connectors draw
 * in the batched tiles over every card (connectorStrokes.ts); a connector a card stacked above it
 * covers (lineBurial.ts) is drawn here instead, as a Graphics of its own among the cards' sprites,
 * at a `zIndex` between the cards under it and the cards over it, so Pixi's sort puts it in its
 * place. Each is drawn again only when its path, its style or the theme changed, moved in the
 * order whenever its place changed, and made and shown only while it meets the screen.
 *
 * ```mermaid
 * flowchart LR
 *   BURIED["Buried connectors: path, style, place"] --> SHOW["show()"]
 *   SHOW -->|"path, style or theme changed"| PAINT["Graphics drawn again"]
 *   SHOW --> Z["zIndex between the cards"]
 *   SHOW --> VISIBLE["visible while on screen"]
 * ```
 */
import type { ConnectorPath, ResolvedConnectorStyle } from "@notorious/model/blocks";
import { type Container, Graphics } from "pixi.js";
import type { Rect } from "./camera.ts";
import { rectsMeet } from "./connectorDrawing.ts";
import type { StyledPath } from "./lineLooks.ts";

/**
 * A buried connector as it is drawn: its path, its style, and where it stacks among the cards
 * (`SpatialIndex.stackBetween`).
 */
export interface BuriedStroke {
  readonly path: ConnectorPath;
  readonly style: ResolvedConnectorStyle;
  readonly stack: number;
}

/**
 * Draws styled paths into a Graphics: the scene's own painter, in its theme.
 */
export type StrokePainter = (graphics: Graphics, paths: readonly StyledPath[]) => void;

/**
 * One buried connector's Graphics and what it was drawn from.
 */
interface Drawn {
  readonly graphics: Graphics;
  path: ConnectorPath;
  style: ResolvedConnectorStyle;
  theme: object;
}

/**
 * The buried connectors drawn among the cards' sprites.
 */
export class BuriedStrokes {
  readonly #container: Container;
  readonly #drawn = new Map<string, Drawn>();
  /**
   * How many times a connector was drawn again so far, for tests.
   */
  #painted = 0;

  /**
   * Draws into `container`, the cards' container, which sorts its children by `zIndex`.
   */
  constructor(container: Container) {
    this.#container = container;
  }

  /**
   * How many buried connectors are drawn.
   */
  get size(): number {
    return this.#drawn.size;
  }

  /**
   * How many times a connector was drawn again so far.
   */
  get painted(): number {
    return this.#painted;
  }

  /**
   * Whether connector `id` is drawn here.
   */
  has(id: string): boolean {
    return this.#drawn.has(id);
  }

  /**
   * Draws `strokes` and lets every other connector go: a new one drawn, one whose path, style or
   * `theme` changed drawn again, each placed at its stack and shown while it meets `view`, or
   * hidden with no view (when the card layer draws the cards).
   */
  show(
    strokes: ReadonlyMap<string, BuriedStroke>,
    view: Rect | null,
    paint: StrokePainter,
    theme: object,
  ): void {
    // Connectors no longer buried, or gone, take their Graphics with them.
    for (const [id, drawn] of this.#drawn) {
      if (strokes.has(id)) continue;
      drawn.graphics.destroy();
      this.#drawn.delete(id);
    }
    // Each buried one on screen is drawn when new or changed, then placed and shown; one off
    // screen is not drawn at all until it comes on screen, so a zoom that buries hundreds of
    // connectors makes the Graphics of the few in view (#1103).
    for (const [id, stroke] of strokes) {
      const visible = view !== null && rectsMeet(stroke.path.bounds, view);
      let drawn = this.#drawn.get(id);
      if (drawn === undefined) {
        if (!visible) continue;
        const graphics = new Graphics();
        this.#container.addChild(graphics);
        drawn = { graphics, path: stroke.path, style: stroke.style, theme };
        this.#drawn.set(id, drawn);
        this.#paint(drawn, paint);
      } else if (
        visible &&
        (drawn.path !== stroke.path || drawn.style !== stroke.style || drawn.theme !== theme)
      ) {
        drawn.path = stroke.path;
        drawn.style = stroke.style;
        drawn.theme = theme;
        this.#paint(drawn, paint);
      }
      const { graphics } = drawn;
      if (graphics.zIndex !== stroke.stack) graphics.zIndex = stroke.stack;
      if (graphics.visible !== visible) graphics.visible = visible;
    }
  }

  /**
   * Draws one connector again.
   */
  #paint(drawn: Drawn, paint: StrokePainter): void {
    this.#painted++;
    paint(drawn.graphics, [{ path: drawn.path, style: drawn.style }]);
  }

  /**
   * Lets every connector go.
   */
  clear(): void {
    for (const drawn of this.#drawn.values()) drawn.graphics.destroy();
    this.#drawn.clear();
  }
}
