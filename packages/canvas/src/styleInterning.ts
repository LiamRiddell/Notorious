/**
 * @module
 * One shared object per distinct style (#213): the scene hands every block it takes in a style
 * equal to another's as the same frozen object, so `sameDrawing` compares styles by identity and
 * a block whose patch carried an equal style is not drawn again. A block with no style holds
 * `NO_STYLE`. The table is bounded: past MAX_INTERNED styles it starts again, which costs only a
 * redraw of the blocks whose style object then changes.
 *
 * ```mermaid
 * flowchart LR
 *   PATCH["A block's style from a patch"] --> KEY["Its fields, in order, as a key"]
 *   KEY --> KNOWN{"Known?"}
 *   KNOWN -->|yes| SHARED["The shared object"]
 *   KNOWN -->|no| FROZEN["Frozen, kept, handed out"]
 * ```
 */
import { type BlockStyle, NO_STYLE, STYLE_FIELDS } from "@notorious/model/blocks";

/**
 * The most distinct styles kept before the table starts again.
 */
export const MAX_INTERNED = 4_096;

/**
 * The shared style objects of one scene.
 */
export class StyleInterner {
  readonly #known = new Map<string, BlockStyle>();

  /**
   * The shared object equal to `style`: NO_STYLE for a style that sets nothing (or a value that
   * is no style at all), otherwise the first frozen style seen with the same fields.
   */
  intern(style: BlockStyle): BlockStyle {
    if (style === NO_STYLE || typeof style !== "object" || style === null) return NO_STYLE;
    const key = keyOf(style);
    if (key === "") return NO_STYLE;
    const known = this.#known.get(key);
    if (known !== undefined) return known;
    if (this.#known.size >= MAX_INTERNED) this.#known.clear();
    const kept = Object.isFrozen(style) ? style : Object.freeze({ ...style });
    this.#known.set(key, kept);
    return kept;
  }

  /**
   * How many distinct styles are kept.
   */
  get size(): number {
    return this.#known.size;
  }
}

/**
 * A style's own fields, in the protocol's order, as text: equal styles give equal keys, and a
 * style that sets nothing gives "".
 */
function keyOf(style: BlockStyle): string {
  const parts: string[] = [];
  for (const field of STYLE_FIELDS) {
    if (!Object.hasOwn(style, field)) continue;
    const value: unknown = style[field];
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      parts.push(`${field}=${typeof value}:${String(value)}`);
    }
  }
  return parts.join(";");
}
