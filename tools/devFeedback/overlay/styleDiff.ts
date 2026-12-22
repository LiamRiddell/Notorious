/// <reference lib="dom" />
/**
 * @module
 * The visual CSS diff (docs/architecture/dev-feedback.md, Visual CSS diff): what the style changes
 * of a thread did to the element it follows, as rows a person reads: the property, its value
 * before and after, a swatch for a color, and the name of the kit token that holds the value.
 *
 * The values are the browser's computed values, read by the live morph before and after each swap.
 * The names come from a reverse lookup (ADR-0642): every custom property the page's style sheets
 * declare on the root is resolved by the browser on a probe element kept in the overlay's own
 * shadow root, and a value is matched to the tokens of the property's family (space, radius, font
 * size, color) that resolve to it, semantic tokens before primitives. The names of the old side are
 * read before the swap and stored with the change; the new side is read after it, once for each
 * theme and style generation. A value no token holds shows with no name, which says it is not from
 * the kit.
 */
import { checkJson } from "@notorious/validation";
import { FEEDBACK_MARKER } from "../marker.ts";
import {
  STYLE_DIFF_LIMITS,
  type StyleChangeRecord,
  type StyleDiff,
  styleDiffsSchema,
} from "../schema.ts";
import { rememberSafely } from "./dock.ts";

/**
 * The key the diffs are kept under in session storage, so a reload keeps what the page showed.
 */
export const STYLE_DIFFS_KEY = "notorious.feedback.styleDiffs";

/**
 * What kind of value a property holds, which says how a value is drawn.
 */
export type ValueKind = "color" | "length" | "other";

/**
 * The family of tokens a property's value is named from: the kit names its tokens by family, so a
 * 16px font size is never named by the 16px spacing step.
 */
export type TokenFamily = "space" | "radius" | "fontSize" | "color" | "other";

/**
 * The family of a property.
 */
export function familyOf(property: string): TokenFamily {
  if (property === "color" || /Color$/.test(property)) return "color";
  if (/^(padding|margin|rowGap|columnGap|gap)/.test(property)) return "space";
  if (/^border\w*Radius$/.test(property)) return "radius";
  return property === "fontSize" ? "fontSize" : "other";
}

/**
 * The kind of value a property holds.
 */
export function kindOf(property: string): ValueKind {
  const family = familyOf(property);
  if (family === "color") return "color";
  return family === "other" && property !== "letterSpacing" ? "other" : "length";
}

/**
 * The names a family's tokens have in the kit. A color token is any token that is not one of the
 * other families' or a motion, layer or stroke token.
 */
const FAMILY_NAMES: Readonly<Record<TokenFamily, RegExp>> = {
  space: /^--space-/,
  radius: /^--radius-/,
  fontSize: /^--text-[a-zA-Z0-9-]*-size$/,
  color:
    /^--(?!space-|radius-|text-|duration-|ease-|z-|stroke-|opacity-|scale-|font-|icon-|shadow-)/,
  other: /^$/,
};

/**
 * The properties that are the four sides or corners of one shorthand, in CSS order.
 */
const SHORTHANDS: readonly { readonly name: string; readonly parts: readonly string[] }[] = [
  {
    name: "padding",
    parts: ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft"],
  },
  { name: "margin", parts: ["marginTop", "marginRight", "marginBottom", "marginLeft"] },
  {
    name: "borderRadius",
    parts: [
      "borderTopLeftRadius",
      "borderTopRightRadius",
      "borderBottomRightRadius",
      "borderBottomLeftRadius",
    ],
  },
  {
    name: "borderColor",
    parts: ["borderTopColor", "borderRightColor", "borderBottomColor", "borderLeftColor"],
  },
];

/**
 * One row of the card: a property, or the four sides of a shorthand, with both values.
 */
export interface DiffRow {
  readonly property: string;
  readonly before: string;
  readonly after: string;
  readonly kind: ValueKind;
  readonly family: TokenFamily;
  /**
   * True when the row is one value for all four sides, which a token can name.
   */
  readonly single: boolean;
  /**
   * The tokens that held the value before the swap, read before it.
   */
  readonly beforeTokens: readonly string[];
}

/**
 * CSS's short form of four sides: one value when all are alike, two when opposite sides are.
 */
export function shortForm(values: readonly [string, string, string, string]): string {
  const [top, right, bottom, left] = values;
  if (top === right && right === bottom && bottom === left) return top;
  if (top === bottom && right === left) return `${top} ${right}`;
  return values.join(" ");
}

/**
 * The rows of `changes`, with the four sides of padding, margin, radius and border color folded
 * into one row when every side changed; a change to some sides only stays a row for each.
 */
export function rowsOf(changes: readonly StyleChangeRecord[]): readonly DiffRow[] {
  // A shorthand row stands for four properties, which are then not listed again below it.
  const byName = new Map(changes.map((change) => [change.property, change]));
  const used = new Set<string>();
  const rows: DiffRow[] = [];
  for (const shorthand of SHORTHANDS) {
    const parts = shorthand.parts.map((part) => byName.get(part));
    if (parts.some((part) => part === undefined)) continue;
    const before = parts.map((part) => part?.before ?? "");
    const after = parts.map((part) => part?.after ?? "");
    for (const part of shorthand.parts) used.add(part);
    const single = new Set(before).size === 1 && new Set(after).size === 1;
    rows.push({
      property: shorthand.name,
      before: shortForm([before[0] ?? "", before[1] ?? "", before[2] ?? "", before[3] ?? ""]),
      after: shortForm([after[0] ?? "", after[1] ?? "", after[2] ?? "", after[3] ?? ""]),
      kind: kindOf(shorthand.name),
      family: familyOf(shorthand.name),
      single,
      beforeTokens: single ? parts[0]?.beforeTokens ?? [] : [],
    });
  }
  for (const change of changes) {
    if (used.has(change.property)) continue;
    rows.push({
      property: change.property,
      before: change.before,
      after: change.after,
      kind: kindOf(change.property),
      family: familyOf(change.property),
      single: true,
      beforeTokens: change.beforeTokens ?? [],
    });
  }
  return rows;
}

/**
 * A property's name as words, for a row: `paddingTop` is `padding top`.
 */
export function wordsOfProperty(property: string): string {
  return property.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`);
}

/**
 * The changes of a thread so far, folded with a new swap's changes: the value a property had
 * before the first change (with the tokens it had then) and the value it has now. A property that
 * is back where it started is no longer a change, so a reverted thread shows an empty diff. `cut`
 * is true when the limit left some out.
 */
export function foldChangesCapped(
  previous: readonly StyleChangeRecord[],
  next: readonly StyleChangeRecord[],
): { readonly changes: readonly StyleChangeRecord[]; readonly cut: boolean } {
  const folded = new Map(previous.map((change) => [change.property, change]));
  for (const change of next) {
    const first = folded.get(change.property);
    const before = first?.before ?? change.before;
    const beforeTokens = first === undefined ? change.beforeTokens : first.beforeTokens;
    if (before === change.after) folded.delete(change.property);
    else {
      folded.set(change.property, {
        property: change.property,
        before,
        after: change.after,
        ...(beforeTokens === undefined ? {} : { beforeTokens }),
      });
    }
  }
  const all = [...folded.values()];
  return {
    changes: all.slice(0, STYLE_DIFF_LIMITS.changes),
    cut: all.length > STYLE_DIFF_LIMITS.changes,
  };
}

/**
 * The folded changes alone.
 */
export function foldChanges(
  previous: readonly StyleChangeRecord[],
  next: readonly StyleChangeRecord[],
): readonly StyleChangeRecord[] {
  return foldChangesCapped(previous, next).changes;
}

/**
 * What one swap did to a thread's element, as the diff folds it in.
 */
export interface DiffInput {
  readonly changes: readonly StyleChangeRecord[];
  readonly inside: readonly {
    readonly label: string;
    readonly changes: readonly StyleChangeRecord[];
  }[];
  readonly truncated?: boolean;
}

/**
 * The diff of a thread folded with a new swap's changes on the element and on its descendants. A
 * descendant is kept under its label, which the morph makes different for each descendant.
 */
export function foldDiff(previous: StyleDiff | undefined, next: DiffInput): StyleDiff {
  const inside = new Map<string, readonly StyleChangeRecord[]>(
    (previous?.inside ?? []).map((entry) => [entry.label, entry.changes]),
  );
  let truncated = previous?.truncated === true || next.truncated === true;
  for (const entry of next.inside) {
    const folded = foldChangesCapped(inside.get(entry.label) ?? [], entry.changes);
    truncated = truncated || folded.cut;
    inside.set(entry.label, folded.changes);
  }
  const own = foldChangesCapped(previous?.changes ?? [], next.changes);
  const kept = [...inside].filter(([, changes]) => changes.length > 0);
  truncated = truncated || own.cut || kept.length > STYLE_DIFF_LIMITS.inside;
  return {
    changes: [...own.changes],
    inside: kept
      .slice(0, STYLE_DIFF_LIMITS.inside)
      .map(([label, changes]) => ({ label, changes: [...changes] })),
    ...(truncated ? { truncated } : {}),
  };
}

/**
 * Descendants that changed in the same way, shown once with how many there were: the rows of five
 * list items that all got the same padding are one entry, `li.row ×5`.
 */
export function collapseInside(
  inside: StyleDiff["inside"],
): readonly {
  readonly label: string;
  readonly count: number;
  readonly entry: StyleDiff["inside"][number];
}[] {
  const groups = new Map<
    string,
    { label: string; count: number; entry: StyleDiff["inside"][number] }
  >();
  for (const entry of inside) {
    const base = entry.label.replace(/ #\d+$/, "");
    const key = `${base}\u0000${JSON.stringify(entry.changes)}`;
    const known = groups.get(key);
    if (known === undefined) groups.set(key, { label: base, count: 1, entry });
    else known.count += 1;
  }
  return [...groups.values()];
}

/**
 * True when a diff shows nothing.
 */
export function isEmptyDiff(diff: StyleDiff): boolean {
  return diff.changes.length === 0 && diff.inside.length === 0;
}

/**
 * The values a swatch is drawn for: a color the browser computed, in a form it reads back safely.
 * Nothing else is ever put in a style, so a hostile value cannot reach one.
 */
export function swatchOf(value: string): string | null {
  return /^(rgba?|hsla?|color|oklch|oklab|lab|lch)\([0-9a-z%.,/\s+-]{1,100}\)$/i.test(value) ||
      value === "transparent"
    ? value
    : null;
}

/**
 * The names of the custom properties that hold each value, in the order the page declares them,
 * semantic tokens before the kit's primitive palette.
 */
export class TokenIndex {
  readonly #byValue = new Map<string, string[]>();

  constructor(entries: readonly (readonly [string, string])[]) {
    for (const [name, value] of entries) {
      if (!/^--[a-zA-Z0-9-]{1,80}$/.test(name)) continue;
      const key = value.trim().toLowerCase();
      const names = this.#byValue.get(key);
      if (names === undefined) this.#byValue.set(key, [name]);
      else names.push(name);
    }
  }

  /**
   * The tokens that resolve to `value`, none when no token does. With a `family`, only that
   * family's tokens; on a collision a semantic token comes before a primitive (`--palette-*`).
   */
  namesFor(value: string, family?: TokenFamily): readonly string[] {
    const all = this.#byValue.get(value.trim().toLowerCase()) ?? [];
    const named = family === undefined
      ? all
      : all.filter((name) => FAMILY_NAMES[family].test(name));
    const primitive = (name: string): number => name.startsWith("--palette-") ? 1 : 0;
    return [...named].sort((first, second) => primitive(first) - primitive(second));
  }
}

/**
 * The most custom properties one lookup reads, so a page with a great many cannot cost a frame.
 */
const TOKEN_CAP = 1_500;

/**
 * How long one lookup may take, in milliseconds, before it keeps what it has.
 */
export const TOKEN_READ_MILLISECONDS = 4;

/**
 * The selectors whose custom properties are the page's tokens: the root, and the root with a theme
 * attribute or class, never a part of the page below it.
 */
const ROOT_SELECTOR = /^(:root|html|\[data-theme[^\]]*\])(\[[^\]]*\]|\.[\w-]+)*$/;

/**
 * Adds to `names` the custom properties declared on the root by `rules`, looking into the rules
 * that group others (media, layers, supports) a few levels deep.
 */
function collectTokens(rules: CSSRuleList, names: Set<string>, depth: number): void {
  for (const rule of rules) {
    if (names.size >= TOKEN_CAP) return;
    if (rule instanceof CSSStyleRule) {
      if (!rule.selectorText.split(",").some((part) => ROOT_SELECTOR.test(part.trim()))) continue;
      for (const property of rule.style) if (property.startsWith("--")) names.add(property);
    } else if (rule instanceof CSSGroupingRule && depth < 3) {
      collectTokens(rule.cssRules, names, depth + 1);
    }
  }
}

/**
 * The custom property names the page's style sheets declare on the root, at most `TOKEN_CAP`. A
 * sheet from another origin cannot be read and is skipped.
 */
export function declaredTokens(document: Document): readonly string[] {
  const names = new Set<string>();
  for (const sheet of document.styleSheets) {
    try {
      collectTokens(sheet.cssRules, names, 0);
    } catch (error) {
      // A sheet from another origin refuses to be read; the tokens it holds cannot be named.
      if (!(error instanceof DOMException)) throw error;
    }
  }
  return [...names].slice(0, TOKEN_CAP);
}

/**
 * The lookups of a page, one for colors and one for lengths.
 */
export interface TokenIndexes {
  readonly color: TokenIndex;
  readonly length: TokenIndex;
}

/**
 * The lookups with nothing in them, for a page that has not been read.
 */
export const NO_TOKENS: TokenIndexes = { color: new TokenIndex([]), length: new TokenIndex([]) };

/**
 * Reads what each declared token resolves to in the page as it is now (so the theme shown is the
 * theme looked up): one probe for each token and kind, appended together to `mount`, read once and
 * removed, stopping at the budget. The probes are hidden, hold no text and are marked, and `mount`
 * is the overlay's own shadow root, so the page's observers never see them.
 */
export function readTokenIndexes(
  document: Document,
  mount: Node,
  budget: number = TOKEN_READ_MILLISECONDS,
): TokenIndexes {
  const view = document.defaultView;
  const root = view?.getComputedStyle(document.documentElement);
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.setAttribute("data-feedback-probe", "");
  host.style.cssText = "position:fixed;visibility:hidden;pointer-events:none;contain:strict";
  const probes: {
    readonly name: string;
    readonly kind: "color" | "length";
    readonly probe: Element;
  }[] = [];
  for (const name of declaredTokens(document)) {
    // A token is probed as a color or a length only when the browser accepts its own value as one:
    // a value a property refuses would resolve to that property's start value and name every token.
    const raw = root?.getPropertyValue(name).trim() ?? "";
    for (const kind of ["color", "length"] as const) {
      const property = kind === "color" ? "color" : "padding-left";
      if (raw === "" || typeof CSS === "undefined" || !CSS.supports(property, raw)) continue;
      const probe = document.createElement("i");
      probe.style.setProperty(property, `var(${name})`);
      host.append(probe);
      probes.push({ name, kind, probe });
    }
  }
  mount.appendChild(host);
  const started = performance.now();
  const color: [string, string][] = [];
  const length: [string, string][] = [];
  for (const { name, kind, probe } of probes) {
    // The budget is checked each few probes, so a page of a great many tokens keeps what it read.
    if (color.length + length.length > 0 && (color.length + length.length) % 32 === 0) {
      if (performance.now() - started > budget) break;
    }
    const style = view?.getComputedStyle(probe);
    if (style === undefined) continue;
    if (kind === "color") color.push([name, style.color]);
    else length.push([name, style.paddingLeft]);
  }
  host.remove();
  return { color: new TokenIndex(color), length: new TokenIndex(length) };
}

/**
 * The tokens of a family that hold `value`: colors from the color lookup, the other families from
 * the length lookup, and none for a property no family names.
 */
export function namesIn(
  indexes: TokenIndexes,
  family: TokenFamily,
  value: string,
): readonly string[] {
  if (family === "other") return [];
  return (family === "color" ? indexes.color : indexes.length).namesFor(value, family);
}

/**
 * The tokens that name `value` of a row, when the row is one value for all four sides and holds a
 * color or a length.
 */
export function tokensFor(row: DiffRow, value: string, indexes: TokenIndexes): readonly string[] {
  return row.single ? namesIn(indexes, row.family, value) : [];
}

/**
 * The key of the page's theme: what changes when the person switches it.
 */
export function themeKey(document: Document): string {
  const root = document.documentElement;
  const dark = document.defaultView?.matchMedia?.("(prefers-color-scheme: dark)").matches === true;
  return `${root.className}|${root.getAttribute("data-theme") ?? ""}|${dark}`;
}

/**
 * The lookups of the page, built once for each theme and style generation and kept until either
 * changes. The generation goes up when the page's style text is replaced.
 */
export class TokenCache {
  #generation = 0;
  #key = "";
  #value: TokenIndexes | null = null;

  /**
   * Says the page's style sheets changed, so the next read builds the lookups again.
   */
  stale(): void {
    this.#generation += 1;
  }

  /**
   * The lookups of the page now, from the cache when its theme and generation are the same.
   */
  read(document: Document): TokenIndexes {
    const key = `${themeKey(document)}|${this.#generation}`;
    if (this.#value !== null && key === this.#key) return this.#value;
    const mount = document.getElementById(FEEDBACK_MARKER)?.shadowRoot ??
      document.body ?? document.documentElement;
    this.#value = readTokenIndexes(document, mount);
    this.#key = key;
    return this.#value;
  }
}

/**
 * The diffs of a tab's threads, readable as an external store, and kept in session storage. It
 * also holds what the card needs beside them: the lookups of the page, the thread colors and the
 * element each diff is about.
 */
export class StyleDiffStore {
  readonly #storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem">;
  readonly #listeners = new Set<() => void>();
  readonly #elements = new Map<string, WeakRef<Element>>();
  readonly tokens = new TokenCache();
  #diffs: ReadonlyMap<string, StyleDiff> | null = null;

  /**
   * The storage is asked for when the store is first read, so a store can be made before the
   * overlay that owns the storage is.
   */
  constructor(storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem">) {
    this.#storage = storage;
  }

  /**
   * The diff of a thread, or undefined when its page has not changed.
   */
  get(id: string): StyleDiff | undefined {
    return this.snapshot().get(id);
  }

  /**
   * Folds a swap's changes into a thread's diff and tells every reader. `element` is the element
   * the thread follows: a diff of another element is dropped first, since it is about something
   * else. `before` is the lookup read before the swap, which names the old side of each change.
   */
  record(id: string, next: DiffInput, element?: Element, before?: TokenIndexes): void {
    const known = this.#elements.get(id)?.deref();
    const previous = element !== undefined && known !== undefined && known !== element
      ? undefined
      : this.get(id);
    if (element !== undefined) this.#elements.set(id, new WeakRef(element));
    const named = before === undefined ? next : {
      ...next,
      changes: annotate(next.changes, before),
      inside: next.inside.map((entry) => ({ ...entry, changes: annotate(entry.changes, before) })),
    };
    this.#replace(id, foldDiff(previous, named));
  }

  /**
   * Forgets a thread's diff, for a thread that left the page or whose element is lost.
   */
  forget(id: string): void {
    this.#elements.delete(id);
    if (this.get(id) !== undefined) this.#replace(id, { changes: [], inside: [] });
  }

  #replace(id: string, diff: StyleDiff): void {
    const kept = new Map(this.snapshot());
    if (isEmptyDiff(diff)) kept.delete(id);
    else kept.set(id, diff);
    // The oldest thread's diff goes first, so what is kept always reads back.
    for (const oldest of kept.keys()) {
      if (kept.size <= STYLE_DIFF_LIMITS.threads) break;
      kept.delete(oldest);
    }
    this.#diffs = kept;
    this.#keep(kept);
    for (const listener of this.#listeners) listener();
  }

  readonly subscribe = (listener: () => void): () => void => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /**
   * Every diff, as a value that is a new one whenever a diff changes, for a reader to compare.
   */
  readonly snapshot = (): ReadonlyMap<string, StyleDiff> => {
    this.#diffs ??= this.#load();
    return this.#diffs;
  };

  #keep(diffs: ReadonlyMap<string, StyleDiff>): void {
    const storage = this.#storage();
    if (diffs.size === 0) return storage.removeItem(STYLE_DIFFS_KEY);
    rememberSafely(storage, STYLE_DIFFS_KEY, JSON.stringify({ diffs: Object.fromEntries(diffs) }));
  }

  #load(): ReadonlyMap<string, StyleDiff> {
    const storage = this.#storage();
    const saved = storage.getItem(STYLE_DIFFS_KEY);
    if (saved === null) return new Map();
    const read = checkJson(styleDiffsSchema, saved, "style diffs");
    // A value that does not read is dropped, as every kept value of the overlay is.
    if (!read.ok) {
      storage.removeItem(STYLE_DIFFS_KEY);
      return new Map();
    }
    return new Map(Object.entries(read.value.diffs));
  }
}

/**
 * The changes with the tokens that held each old value, read in `before`, so the old side keeps its
 * names even when the swap redefines the tokens.
 */
export function annotate(
  changes: readonly StyleChangeRecord[],
  before: TokenIndexes,
): readonly StyleChangeRecord[] {
  return changes.map((change) => {
    const names = namesIn(before, familyOf(change.property), change.before).slice(0, 3);
    return names.length === 0 ? change : { ...change, beforeTokens: [...names] };
  });
}
