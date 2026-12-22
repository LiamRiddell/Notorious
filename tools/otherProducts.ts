/**
 * @module
 * The one list of other products' names that nothing a person or an agent sees may use
 * (ADR-0656). A command's title and description, a parameter's description and every message in
 * the catalogs describe what Notorious does in its own words; the plan pages, the ADRs and code
 * comments keep their references as the design's history and are not checked. Tests import it as
 * `#other-products`, from a `tests/` folder only, so the list itself never ships.
 */

/**
 * A product whose name is kept out of shipped words.
 */
export interface OtherProduct {
  /**
   * The name as the product writes it.
   */
  readonly name: string;
  /**
   * Whether the name is also an English word, so only its capitalized form counts: "Notion" is
   * the product and "notion" is a word.
   */
  readonly alsoAWord: boolean;
}

/**
 * Every product the guard knows. Add a name here and the guard checks it everywhere at once.
 */
export const OTHER_PRODUCTS: readonly OtherProduct[] = Object.freeze([
  { name: "Miro", alsoAWord: false },
  { name: "Figma", alsoAWord: false },
  { name: "FigJam", alsoAWord: false },
  { name: "Obsidian", alsoAWord: true },
  { name: "Excalidraw", alsoAWord: false },
  { name: "tldraw", alsoAWord: false },
  { name: "Canva", alsoAWord: false },
  { name: "Notion", alsoAWord: true },
  { name: "Mural", alsoAWord: true },
  { name: "Lucid", alsoAWord: true },
  { name: "Lucidchart", alsoAWord: false },
  { name: "Lucidspark", alsoAWord: false },
  { name: "Whimsical", alsoAWord: true },
  { name: "Milanote", alsoAWord: false },
  { name: "Jamboard", alsoAWord: false },
  { name: "Stormboard", alsoAWord: false },
  { name: "Conceptboard", alsoAWord: false },
  { name: "Trello", alsoAWord: false },
  { name: "Visio", alsoAWord: false },
  { name: "draw.io", alsoAWord: false },
  { name: "diagrams.net", alsoAWord: false },
  { name: "PowerPoint", alsoAWord: false },
  { name: "Keynote", alsoAWord: true },
  { name: "Logseq", alsoAWord: false },
  { name: "Roam Research", alsoAWord: false },
  { name: "Google Docs", alsoAWord: false },
  { name: "Apple Notes", alsoAWord: false },
  { name: "XMind", alsoAWord: false },
  { name: "MindMeister", alsoAWord: false },
]);

/**
 * Characters a person cannot see that could hide a name from a plain match: zero width and
 * other format characters, and the soft hyphen.
 */
const INVISIBLE = /[\p{Cf}\u00AD]/gu;

/**
 * Escapes the characters of a name that mean something in a regular expression.
 */
function escapeName(name: string): string {
  return name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * One matcher per product: the name between characters that are not letters, digits or an
 * underscore, so "Miro's" and "Miro." match and "Miroslav" does not. Words that are also
 * ordinary English match only when capitalized.
 */
const MATCHERS: readonly { readonly product: OtherProduct; readonly pattern: RegExp }[] = Object
  .freeze(
    OTHER_PRODUCTS.map((product) => ({
      product,
      pattern: new RegExp(
        `(?<![\\p{L}\\p{N}_])${escapeName(product.name)}(?![\\p{L}\\p{N}_])`,
        product.alsoAWord ? "u" : "iu",
      ),
    })),
  );

/**
 * The names of the products that `text` mentions, in the list's order. The text is first
 * normalized (compatibility forms such as full width letters become plain ones) and stripped of
 * invisible characters, so neither can hide a name.
 */
export function otherProductsIn(text: string): string[] {
  const plain = text.normalize("NFKC").replace(INVISIBLE, "");
  return MATCHERS.filter(({ pattern }) => pattern.test(plain)).map(({ product }) => product.name);
}

/**
 * Every title and description inside a JSON Schema, however deep, in reading order. A value that
 * is not an object or a list holds none.
 */
export function wordsOfSchema(schema: unknown): string[] {
  if (Array.isArray(schema)) return schema.flatMap(wordsOfSchema);
  if (typeof schema !== "object" || schema === null) return [];
  const words: string[] = [];
  for (const [key, value] of Object.entries(schema)) {
    if ((key === "description" || key === "title") && typeof value === "string") {
      words.push(value);
    } else {
      words.push(...wordsOfSchema(value));
    }
  }
  return words;
}

/**
 * Where a guard found a product's name: what held it and the names it held.
 */
export interface ProductMention {
  readonly where: string;
  readonly products: readonly string[];
}

/**
 * The mentions among labeled texts, for a guard to compare with nothing.
 */
export function mentionsIn(
  texts: ReadonlyMap<string, string> | readonly (readonly [string, string])[],
): ProductMention[] {
  const mentions: ProductMention[] = [];
  for (const [where, text] of texts) {
    const products = otherProductsIn(text);
    if (products.length > 0) mentions.push({ where, products });
  }
  return mentions;
}
