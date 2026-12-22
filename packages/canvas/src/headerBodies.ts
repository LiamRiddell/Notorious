/**
 * @module
 * Whether another block's body lies under a header's pill (design specification §3.2, Neighbors,
 * rule 1): a full header over another block's body becomes a chip. The blocks meeting the pill are
 * asked of the spatial index, so the check reads the few blocks near one header and never the
 * board. A frame is no body, since a block's header sits over the frame that holds it, and a
 * group draws nothing of its own.
 */
import { blockDefinition, GROUP } from "@notorious/model/blocks";
import type { Rect } from "./camera.ts";
import type { DrawnLabel } from "./drawnLabels.ts";

/**
 * What the check reads of the board: the blocks meeting a rectangle, and each block's kind.
 */
export interface BodySource {
  query(area: Rect): Set<string>;
}

/**
 * Whether a block of kind `kind` has a body a header must not cover: a kind that holds other
 * blocks (a frame) or draws nothing (a group) has none.
 */
export function hasBody(kind: string): boolean {
  if (kind === GROUP.kind) return false;
  return blockDefinition(kind)?.canContain === false;
}

/**
 * Whether a block other than `id`, with a body, meets `pill`, a header's rectangle in board
 * units: `kindOf` says each block's kind, or undefined for one that is not drawn.
 */
export function bodyUnder(
  source: BodySource,
  kindOf: (id: string) => string | undefined,
  id: string,
  pill: Rect,
): boolean {
  for (const other of source.query(pill)) {
    if (other === id) continue;
    const kind = kindOf(other);
    if (kind !== undefined && hasBody(kind)) return true;
  }
  return false;
}

/**
 * What was found for one header: for which version of the board and at which zoom, and whether a
 * body lay under its pill.
 */
interface Found {
  readonly version: number;
  readonly zoom: number;
  readonly hit: boolean;
}

/**
 * The answers kept for the headers drawn: a cull hands back the same label for a header that did
 * not change (`shownLabel`), so a pan, or a settle with the board and the zoom as they were, asks
 * the index nothing for it. A change to the board or to the zoom asks again.
 */
export class BodyMemory {
  readonly #source: BodySource;
  readonly #kindOf: (id: string) => string | undefined;
  readonly #found = new WeakMap<DrawnLabel, Found>();

  /**
   * A memory over `source`, with `kindOf` giving each block's kind.
   */
  constructor(source: BodySource, kindOf: (id: string) => string | undefined) {
    this.#source = source;
    this.#kindOf = kindOf;
  }

  /**
   * Whether a body lies under `label`'s pill (a rectangle in board units) at `zoom`, with the board
   * as it is at `version`.
   */
  meets(label: DrawnLabel, pill: Rect, version: number, zoom: number): boolean {
    const known = this.#found.get(label);
    if (known !== undefined && known.version === version && known.zoom === zoom) return known.hit;
    const hit = bodyUnder(this.#source, this.#kindOf, label.id, pill);
    this.#found.set(label, { version, zoom, hit });
    return hit;
  }
}
