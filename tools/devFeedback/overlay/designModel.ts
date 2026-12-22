/**
 * @module
 * The parts of design mode that need no page (ADR-0639, ADR-0646): what a key means while the design
 * view is open, how a variation is named, the rows of the option list, where the name tag of the
 * picked element sits, and the one stylesheet that makes a switch between variations a transition the
 * page's own motion tokens time. Pure, so each is tested without a browser.
 */
import { VARIATION_LIMITS } from "../variations.ts";

/**
 * What a key does while a design card is open.
 */
export type DesignIntent =
  | { readonly kind: "select"; readonly place: number }
  | { readonly kind: "pick" }
  | { readonly kind: "discard" }
  | { readonly kind: "revise" };

/**
 * What the model needs to read a key.
 */
export interface DesignKeyContext {
  /**
   * The phase of the view: keys 1 to 5, 0, the arrows, R and Enter act only on a ready round.
   */
  readonly ready: boolean;
  /**
   * True while the card shows a refused or empty round, where R revises the brief.
   */
  readonly refused?: boolean;
  /**
   * How many variations the round holds.
   */
  readonly count: number;
  /**
   * Which place is shown now: 0 is the original.
   */
  readonly current: number;
  /**
   * True when the key went to a field the person types in.
   */
  readonly typing: boolean;
  /**
   * True when the key went to a button or a control that has the key's meaning itself.
   */
  readonly onControl: boolean;
}

/**
 * The keys as an event gives them.
 */
export interface DesignKey {
  readonly key: string;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
}

/**
 * Reads a key while the design view is open: Escape discards from anywhere; with a ready round,
 * 0 to 5 show the original or a variation, Up and Down step through them (wrapping), Enter picks and
 * R moves to the revise field, or, on a refused round, back to the brief. A key with a modifier, or
 * one typed into a field, is never read. Answers null for any other key.
 */
export function designIntent(key: DesignKey, context: DesignKeyContext): DesignIntent | null {
  if (key.altKey || key.ctrlKey || key.metaKey) return null;
  if (key.key === "Escape") return { kind: "discard" };
  if (context.typing) return null;
  // A refused round has no variations to switch between: R takes the owner back to the brief.
  if (context.refused === true && !key.shiftKey && (key.key === "r" || key.key === "R")) {
    return { kind: "revise" };
  }
  if (!context.ready) return null;
  if (/^[0-9]$/.test(key.key)) {
    const place = Number(key.key);
    return place <= context.count ? { kind: "select", place } : null;
  }
  if (key.key === "ArrowUp" || key.key === "ArrowDown") {
    // A control that moves by arrows itself (a segmented switch) takes them.
    if (context.onControl) return null;
    const step = key.key === "ArrowDown" ? 1 : -1;
    const places = context.count + 1;
    return { kind: "select", place: (context.current + step + places) % places };
  }
  if (key.key === "Enter" && !context.onControl) return { kind: "pick" };
  if (key.shiftKey) return null;
  if (key.key === "r" || key.key === "R") return { kind: "revise" };
  return null;
}

/**
 * The letter that names a variation: 1 is A. Place 0 is the original.
 */
export function placeLetter(place: number): string {
  return place <= 0 ? "Original" : String.fromCharCode(64 + Math.min(place, 26));
}

/**
 * The properties a switch animates, so the transition sheet names no more than a variation can set.
 */
const MOVING_PROPERTIES: readonly string[] = [
  "color",
  "background-color",
  "border-color",
  "border-radius",
  "box-shadow",
  "padding",
  "margin",
  "gap",
  "font-size",
  "font-weight",
  "line-height",
  "letter-spacing",
  "opacity",
];

/**
 * The parts of a round that move: for the element itself and for each descendant a rule names, the
 * properties the round sets there that a transition can time, read from the round's stylesheet as
 * `variationCss` writes it. A part no rule names is not in it, so a switch never puts a transition
 * on the rest of the subtree.
 */
export function movingParts(css: string): Map<string, string[]> {
  const parts = new Map<string, Set<string>>();
  const rule =
    /^(?:\[data-nv="[^"]+"\]){4}(?::not\(:hover\):not\(:active\):not\(:focus-visible\))?(?::[a-z-]+)?((?: [^{]+?)?)\{([^}]*)\}$/;
  for (const line of css.split("\n")) {
    const found = rule.exec(line);
    if (found === null) continue;
    // A state on a descendant part is the same part for the transition.
    const tail = (found[1] ?? "").replace(/:[a-z-]+/g, "");
    const properties = (found[2] ?? "").split(";").map((each) => each.split(":")[0] ?? "")
      .filter((name) => MOVING_PROPERTIES.includes(name));
    if (properties.length === 0) continue;
    const held = parts.get(tail) ?? new Set<string>();
    for (const name of properties) held.add(name);
    parts.set(tail, held);
  }
  return new Map([...parts].map(([tail, held]) => [tail, [...held]]));
}

/**
 * The sheet that times a switch with the page's own motion tokens: the parts a round changes move
 * between variations over the swap duration, each on the properties that change and no others, and
 * under reduced motion (the app's setting on the root, or the system's) they jump. The morph of
 * ADR-0638's live updates replaces this through `DesignMotion` when it is on the page.
 */
export function transitionSheet(css: string): string {
  const rules: string[] = [];
  const stopped: string[] = [];
  for (const [tail, properties] of movingParts(css)) {
    const worn = `[data-nv^="fb-"]${tail}`;
    const moving = properties.map((property) =>
      `${property} var(--duration-swap) var(--ease-standard)`
    ).join(", ");
    rules.push(`${worn}{transition:${moving}}`);
    stopped.push(worn);
  }
  if (rules.length === 0) return "";
  const list = stopped.join(", ");
  return [
    ...rules,
    `:root[data-reduced-motion] :is(${list}){transition:none}`,
    `@media (prefers-reduced-motion: reduce){${list}{transition:none}}`,
  ].join("\n");
}

/**
 * The brief a request carries: the owner's words, or the plain request when there are none.
 */
export function briefComment(brief: string, count: number): string {
  const words = brief.trim();
  const base = `Design mode: propose ${count} variation(s) of this element.`;
  return (words === "" ? base : `${base} Brief: ${words}`).slice(0, 4_000);
}

/**
 * The counts a card offers.
 */
export const DESIGN_COUNTS: readonly number[] = [2, 3, 4, VARIATION_LIMITS.variations];

/**
 * What the name tag of the picked element needs to be placed.
 */
export interface TagArea {
  readonly width: number;
  readonly height: number;
}

/**
 * The tag's height as the sheet draws it, used before it is measured, and the gap between the tag and
 * the element, and the margin kept from the window's edge, in window pixels.
 */
export const DESIGN_TAG = { height: 24, gap: 6, edge: 4 } as const;

/**
 * A box in window pixels, by its edges.
 */
export interface EdgeBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/**
 * Where the name tag of the picked element sits. It tries above the element's start corner, below,
 * then beside it (end, then start), and takes the first place that is inside the window and that
 * `blocked` does not call busy (a pin, or page text). When every place is busy it falls back to the
 * first place that fits at all, and then inside the element's top edge. The tag is kept inside the
 * window whatever the numbers are; a number that is not finite is treated as zero.
 */
export function tagPlace(
  box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  tag: TagArea,
  window: TagArea & { readonly left?: number },
  blocked?: (area: EdgeBox) => boolean,
): {
  readonly left: number;
  readonly top: number;
  readonly side: "above" | "below" | "end" | "start" | "inside";
} {
  const finite = (value: number): number => (Number.isFinite(value) ? value : 0);
  const { gap, edge } = DESIGN_TAG;
  const width = Math.max(0, finite(tag.width));
  const height = Math.max(0, finite(tag.height));
  const x = finite(box.x);
  const y = finite(box.y);
  const bottom = y + Math.max(0, finite(box.height));
  const right = x + Math.max(0, finite(box.width));
  const low = edge + finite(window.left ?? 0);
  const high = finite(window.width) - width - edge;
  const keepX = (left: number): number => Math.min(Math.max(low, left), Math.max(low, high));
  // Whatever side is chosen, the tag is kept inside the window's height too.
  const keepY = (top: number): number =>
    Math.min(Math.max(edge, top), Math.max(edge, finite(window.height) - height - edge));
  const candidates = [
    { side: "above" as const, left: keepX(x), top: y - gap - height },
    { side: "below" as const, left: keepX(x), top: bottom + gap },
    { side: "end" as const, left: right + gap, top: y },
    { side: "start" as const, left: x - gap - width, top: y },
  ];
  const fits = (left: number, top: number): boolean =>
    left >= low && left <= high && top >= edge && top <= finite(window.height) - height - edge;
  const free = (left: number, top: number): boolean =>
    blocked === undefined || !blocked({ left, top, right: left + width, bottom: top + height });
  const open = candidates.find((one) => fits(one.left, one.top) && free(one.left, one.top));
  if (open !== undefined) return { ...open, top: keepY(open.top) };
  const plain = candidates.slice(0, 2).find((one) => fits(one.left, one.top));
  if (plain !== undefined) return { ...plain, top: keepY(plain.top) };
  // An element that fills the window (the board's canvas) has the tag at its top end corner inside it,
  // as a pin sits when there is no room above, so it never lands on the logo or the sidebar.
  const corner = Math.min(right, finite(window.width)) - width - gap;
  return { left: keepX(corner), top: keepY(Math.min(y + gap, bottom - height)), side: "inside" };
}

/**
 * The name tag's words: what was picked and the look shown, "Button · B: Quiet outline".
 */
export function tagWords(
  about: string,
  shown: { readonly label: string; readonly title: string } | null,
): string {
  const kind = about.split(" \u00b7 ")[0] ?? about;
  return shown === null
    ? `${kind} \u00b7 Original`
    : `${kind} \u00b7 ${shown.label}: ${shown.title}`;
}

/**
 * One row of the option list.
 */
export interface DesignRow {
  /**
   * The place the row wears: 0 is the original, 1 and up the variations; also the key that wears it.
   */
  readonly place: number;
  readonly key: string;
  /**
   * The badge letter: "A", "B", "C", or empty for the original.
   */
  readonly label: string;
  readonly title: string;
  /**
   * The one line under the title.
   */
  readonly reason: string;
  readonly chips: readonly { readonly text: string; readonly kind: "prop" | "token" }[];
  readonly selected: boolean;
}

/**
 * The most chips one row shows; the rest are one "+n" chip, so a row stays two lines of chips at most.
 */
export const ROW_CHIPS = 3;

/**
 * The rows of the option list for a ready round: the original first, then each variation. A chip is a
 * prop or a token; beyond `ROW_CHIPS` the rest are counted in one chip.
 */
export function designRows(
  variations: readonly {
    readonly label: string;
    readonly title: string;
    readonly reason: string;
    readonly tokens: readonly string[];
    readonly props: readonly string[];
  }[],
  current: number,
): DesignRow[] {
  // The original is always the first row; each variation follows with the key that wears it.
  const rows: DesignRow[] = [{
    place: 0,
    key: "0",
    label: "",
    title: "Original",
    reason: "As it is on the page now.",
    chips: [],
    selected: current === 0,
  }];
  for (const [index, variation] of variations.entries()) {
    const chips = [
      ...variation.props.map((text) => ({ text, kind: "prop" as const })),
      ...variation.tokens.map((text) => ({
        text: text.replace(/^--/, ""),
        kind: "token" as const,
      })),
    ];
    const shown = chips.slice(0, ROW_CHIPS);
    if (chips.length > ROW_CHIPS) {
      shown.push({ text: `+${chips.length - ROW_CHIPS}`, kind: "token" });
    }
    rows.push({
      place: index + 1,
      key: String(index + 1),
      label: variation.label,
      title: variation.title,
      reason: variation.reason,
      chips: shown,
      selected: current === index + 1,
    });
  }
  return rows;
}

/**
 * The rows still on the way in a round that is being written: one for each, numbered after the rows
 * that are in, with the label it will have (A, B, C in the first round, `B1`, `B2` after a revise).
 */
export function pendingRows(state: {
  readonly variations: readonly unknown[];
  readonly arriving?: number | undefined;
  readonly fromLabel?: string | null | undefined;
}): { readonly place: number; readonly label: string }[] {
  const rows = [];
  for (let step = 1; step <= (state.arriving ?? 0); step++) {
    const place = state.variations.length + step;
    rows.push({
      place,
      label: state.fromLabel === undefined || state.fromLabel === null
        ? placeLetter(place)
        : `${state.fromLabel}${place}`,
    });
  }
  return rows;
}

/**
 * The round number the head names: while the agent is making a round it is the next one after the
 * newest the thread holds (round 2 while a revise runs), otherwise the round on show, and never
 * below 1.
 */
export function headRound(state: {
  readonly phase: string;
  readonly round: number;
  readonly latest: number;
}): number {
  const making = state.phase === "generating" ? state.latest + 1 : state.round;
  return Math.max(making, 1);
}
