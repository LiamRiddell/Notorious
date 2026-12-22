/// <reference lib="dom" />
/**
 * @module
 * The live morph (docs/architecture/dev-feedback.md, Live morph): when the page's style text is
 * replaced, each element a thread follows moves from its old look to its new one instead of
 * jumping, and a ring in the thread's color marks it and fades out.
 *
 * The cost is bounded twice. At most `MORPH_ELEMENT_CAP` elements are followed in all, across every
 * thread (each thread's own element first, then the first descendants of the threads in order), and
 * reading stops after `MORPH_READ_MILLISECONDS`; what is left out takes the new look at once. Before
 * the swap the computed styles of the followed elements are read into plain objects; after it they
 * are read once more, then every box is read, and only then is anything written: the changed
 * properties go to the Web Animations API and the rings are added. Reading a computed color, shadow
 * or radius does no layout, but reading padding, margin, gap or type can, so the reads are few and
 * all done before the writes. Only opacity, transform and filter run on the compositor; colors and
 * shadows repaint each frame, and padding, margin and type change layout on the one element that
 * animates them, never on its subtree. The beat and the curve are the kit's tokens read from the
 * page; a page without them gets the change at once. Under reduced motion the element jumps and the
 * ring still shows and leaves, which keeps the meaning.
 */
import { dashedName } from "./describe.ts";

/**
 * How many elements one swap follows at most, in all threads together.
 */
export const MORPH_ELEMENT_CAP = 48;

/**
 * How long the reads of one side of a swap may take before the rest are left out.
 */
export const MORPH_READ_MILLISECONDS = 4;

/**
 * The properties every followed element animates. They only repaint, so a subtree of them is cheap.
 */
export const PAINT_PROPERTIES: readonly string[] = [
  "color",
  "backgroundColor",
  "borderTopColor",
  "borderRightColor",
  "borderBottomColor",
  "borderLeftColor",
  "outlineColor",
  "textDecorationColor",
  "opacity",
  "borderTopLeftRadius",
  "borderTopRightRadius",
  "borderBottomRightRadius",
  "borderBottomLeftRadius",
  "boxShadow",
];

/**
 * The properties only the followed element itself animates, since they move its neighbors.
 */
export const LAYOUT_PROPERTIES: readonly string[] = [
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "marginTop",
  "marginRight",
  "marginBottom",
  "marginLeft",
  "rowGap",
  "columnGap",
  "fontSize",
  "fontWeight",
  "letterSpacing",
];

const ROOT_PROPERTIES: readonly string[] = [...PAINT_PROPERTIES, ...LAYOUT_PROPERTIES];

/**
 * One followed element and the color of the thread that follows it: a CSS color value, the one its
 * pin shows, so the ring and the pin are always the same color.
 */
export interface MorphTarget {
  readonly id: string;
  readonly element: Element;
  readonly color: string;
}

/**
 * The properties of a style that differ between two readings, with both values.
 */
export interface StyleChange {
  readonly property: string;
  readonly before: string;
  readonly after: string;
}

/**
 * The properties whose value differs between two readings. A property read only once is not a
 * change: an element that was not styled before is not morphed from nothing.
 */
export function changedProperties(
  before: Readonly<Record<string, string>>,
  after: Readonly<Record<string, string>>,
): readonly StyleChange[] {
  const changes: StyleChange[] = [];
  for (const property of Object.keys(after)) {
    const was = Object.hasOwn(before, property) ? before[property] : undefined;
    const now = after[property];
    if (was !== undefined && now !== undefined && was !== now) {
      changes.push({ property, before: was, after: now });
    }
  }
  return changes;
}

/**
 * A time token such as `200ms` or `0.3s`, in milliseconds, or null when it is not one.
 */
export function millisecondsOf(token: string): number | null {
  const found = /^\s*(\d{1,6}(?:\.\d{1,6})?|\.\d{1,6})(ms|s)\s*$/.exec(token);
  if (found === null) return null;
  const value = Number(found[1]);
  return found[2] === "s" ? value * 1000 : value;
}

/**
 * The beat and the curve of a morph, read from the page's kit tokens.
 */
export interface MorphBeat {
  readonly duration: number;
  readonly easing: string;
}

/**
 * Reads the beat from the page: `--duration-base` and `--ease-standard` on the root. Null when the
 * page has no usable duration (not a kit page), in which case a change is shown at once.
 */
export function readBeat(document: Document): MorphBeat | null {
  const view = document.defaultView;
  if (view === null) return null;
  const root = view.getComputedStyle(document.documentElement);
  const duration = millisecondsOf(root.getPropertyValue("--duration-base"));
  if (duration === null || duration <= 0) return null;
  return { duration, easing: readCurve(root.getPropertyValue("--ease-standard")) };
}

/**
 * A curve token's value when the browser reads it as a timing function, else the keyword for no
 * easing, so a page with a broken token still moves.
 */
function readCurve(token: string): string {
  const curve = token.trim();
  return curve !== "" && typeof CSS !== "undefined" &&
      CSS.supports("transition-timing-function", curve) === true
    ? curve
    : "linear";
}

/**
 * Reads the named properties of one element into a plain object. Reading a computed style does no
 * layout for these properties, and the copy keeps the old look after the page changes.
 */
export function readStyles(
  element: Element,
  names: readonly string[],
): Record<string, string> {
  const computed = element.ownerDocument.defaultView?.getComputedStyle(element);
  const read: Record<string, string> = {};
  if (computed === undefined) return read;
  for (const name of names) {
    read[name] = computed.getPropertyValue(dashedName(name));
  }
  return read;
}

/**
 * The element and up to `limit - 1` of its descendants, in document order.
 */
export function followedElements(root: Element, limit: number): readonly Element[] {
  const found: Element[] = [root];
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  while (found.length < limit && walker.nextNode() !== null) {
    if (walker.currentNode instanceof Element) found.push(walker.currentNode);
  }
  return found;
}

/**
 * One element a swap follows, and every thread that follows it: the thread whose own element it
 * is (`root`) and the threads whose subtree holds it. They share one reading of the element.
 */
export interface Picked {
  readonly element: Element;
  readonly owners: readonly { readonly target: MorphTarget; readonly root: boolean }[];
}

/**
 * Picks what one swap follows: the element of every target first, then the first descendants of
 * each target in turn, until `limit` or the time `deadline` (a time in milliseconds) is reached.
 * An element two threads follow, or one a thread's subtree holds inside another's, is picked once
 * and has each of its threads as an owner. Says whether anything was left out.
 */
export function collectFollowed(
  targets: readonly MorphTarget[],
  limit: number,
  deadline: number,
  now: () => number,
): { readonly picked: readonly Picked[]; readonly truncated: boolean } {
  const order: Element[] = [];
  const seen = new Set<Element>();
  let truncated = false;
  // Roots first, so a thread near the end of the list is not left out by a big thread before it.
  for (const target of targets) {
    if (seen.has(target.element)) continue;
    if (order.length >= limit || now() > deadline) {
      truncated = true;
      break;
    }
    seen.add(target.element);
    order.push(target.element);
  }
  for (const target of targets) {
    if (now() > deadline) {
      truncated = true;
      break;
    }
    if (order.length >= limit) break;
    for (const element of followedElements(target.element, limit + 1)) {
      if (seen.has(element)) continue;
      if (order.length >= limit || now() > deadline) {
        truncated = true;
        break;
      }
      seen.add(element);
      order.push(element);
    }
  }
  const picked = order.map((element): Picked => ({
    element,
    owners: targets
      .filter((target) => target.element === element || target.element.contains(element))
      .map((target) => ({ target, root: target.element === element })),
  }));
  return { picked, truncated };
}

interface Followed extends Picked {
  /**
   * The look the page's style gave the element before the swap, with no morph running over it.
   */
  readonly before: Record<string, string>;
  /**
   * The look the person saw: the same as `before`, or where a morph still running had reached.
   */
  readonly seen: Record<string, string>;
}

/**
 * What one style swap did to the element a thread follows: what changed on the element itself and
 * on each descendant that changed, by a short label of the descendant (a second descendant with the
 * same label has `#2` after it, so no two are merged). `truncated` is true when the cap or the read
 * budget left some elements out.
 */
export interface MorphOutcome {
  readonly id: string;
  readonly element: Element;
  readonly color: string;
  readonly changes: readonly StyleChange[];
  readonly inside: readonly { readonly label: string; readonly changes: readonly StyleChange[] }[];
  readonly truncated: boolean;
}

/**
 * An outcome with nothing changed yet, for a target.
 */
function emptyOutcome(target: MorphTarget, truncated: boolean): MorphOutcome {
  return {
    id: target.id,
    element: target.element,
    color: target.color,
    changes: [],
    inside: [],
    truncated,
  };
}

/**
 * A short label for a descendant in a diff: its tag, its id or its first class, never its text.
 */
export function labelOf(element: Element): string {
  const tag = element.tagName.toLowerCase();
  if (element.id !== "") return `${tag}#${element.id}`.slice(0, 80);
  const first = element.classList[0];
  return (first === undefined ? tag : `${tag}.${first}`).slice(0, 80);
}

/**
 * The label of a descendant that no earlier label of the same thread has: the second `li.row` is
 * `li.row #2`.
 */
function uniqueLabel(counts: Map<string, number>, element: Element): string {
  const label = labelOf(element);
  const nth = (counts.get(label) ?? 0) + 1;
  counts.set(label, nth);
  return nth === 1 ? label : `${label} #${nth}`.slice(0, 80);
}

/**
 * Where the ring and the status words go, and how motion is asked about.
 */
export interface MorphHost {
  readonly document: Document;
  /**
   * The layer the rings are drawn in (the overlay's pins layer).
   */
  readonly layer: HTMLElement;
  /**
   * True when the person asked for reduced motion.
   */
  readonly reduced: () => boolean;
  /**
   * The time in milliseconds; the page's clock unless a test gives its own.
   */
  readonly now?: () => number;
}

/**
 * One changed target ready to ring: its color, its corner radius and its box now.
 */
interface RingPlan {
  readonly color: string;
  readonly radius: string;
  readonly rect: DOMRect;
}

/**
 * The enter and the exit of a ring, from the kit's tokens on the page.
 */
interface RingBeat {
  readonly enter: number;
  readonly enterEasing: string;
  readonly exit: number;
  readonly exitEasing: string;
}

/**
 * Reads the ring's beat: `--duration-swap` with `--ease-out-strong` in and `--ease-exit` out, the
 * rows of docs/build-prompts/ui/motion.md for a part that enters and a part that leaves. Null when
 * the page has no usable duration.
 */
export function readRingBeat(document: Document): RingBeat | null {
  const root = document.defaultView?.getComputedStyle(document.documentElement);
  if (root === undefined) return null;
  const swap = millisecondsOf(root.getPropertyValue("--duration-swap"));
  if (swap === null || swap <= 0) return null;
  return {
    enter: swap,
    enterEasing: readCurve(root.getPropertyValue("--ease-out-strong")),
    exit: swap,
    exitEasing: readCurve(root.getPropertyValue("--ease-exit")),
  };
}

/**
 * The corner radius of an element as one value, read from its four computed corners.
 */
function radiusOf(styles: Readonly<Record<string, string>>): string {
  const corners = [
    styles["borderTopLeftRadius"],
    styles["borderTopRightRadius"],
    styles["borderBottomRightRadius"],
    styles["borderBottomLeftRadius"],
  ];
  return corners.every((corner) => corner !== undefined && corner !== "") ? corners.join(" ") : "";
}

/**
 * Follows the elements of the threads across a style swap: `begin` before it, `finish` after it.
 */
export class StyleMorph {
  readonly #host: MorphHost;
  #followed: readonly Followed[] = [];
  #beat: MorphBeat | null = null;
  #truncated = false;
  readonly #running = new Set<Animation>();

  constructor(host: MorphHost) {
    this.#host = host;
  }

  #now(): number {
    return this.#host.now?.() ?? performance.now();
  }

  /**
   * Reads the old look of what the targets follow, the first target's element and subtree first,
   * within the cap and the read budget. What is on screen is read first, with any morph still
   * running, then the morph is stopped and the page's own look read: a diff is of the style the
   * page gave and never of a frame, and the new morph starts from where the old one is.
   */
  begin(targets: readonly MorphTarget[]): void {
    const { picked, truncated } = collectFollowed(
      targets,
      MORPH_ELEMENT_CAP,
      this.#now() + MORPH_READ_MILLISECONDS,
      () => this.#now(),
    );
    const namesOf = (item: Picked): readonly string[] =>
      item.owners.some((owner) => owner.root) ? ROOT_PROPERTIES : PAINT_PROPERTIES;
    const visible = this.#running.size > 0
      ? picked.map((item) => readStyles(item.element, namesOf(item)))
      : [];
    this.stop();
    this.#truncated = truncated;
    this.#followed = picked.map((item, index) => {
      const before = readStyles(item.element, namesOf(item));
      return { ...item, before, seen: visible[index] ?? before };
    });
    // The beat is read with the old look: the new style text may be the one that moves the tokens.
    this.#beat = this.#host.reduced() ? null : readBeat(this.#host.document);
  }

  /**
   * Reads the new look, then every box, then plays old to new on every element that changed and
   * rings each target that did. Answers what changed for each target, so the caller can say so and
   * show it.
   */
  finish(): readonly MorphOutcome[] {
    const followed = this.#followed;
    this.#followed = [];
    const deadline = this.#now() + MORPH_READ_MILLISECONDS;
    const plays: { element: Element; changes: readonly StyleChange[] }[] = [];
    const outcomes = new Map<MorphTarget, MorphOutcome>();
    const radii = new Map<MorphTarget, string>();
    const labels = new Map<MorphTarget, Map<string, number>>();
    let truncated = this.#truncated;
    for (const item of followed) {
      // What the budget leaves out has the new look already.
      if (!item.element.isConnected || this.#now() > deadline) {
        truncated = truncated || item.element.isConnected;
        continue;
      }
      const after = readStyles(item.element, Object.keys(item.before));
      const changes = changedProperties(item.before, after);
      // A morph that was still running is carried on from where it had reached.
      const moves = changedProperties(item.seen, after);
      if (changes.length === 0 && moves.length === 0) continue;
      if (moves.length > 0) plays.push({ element: item.element, changes: moves });
      for (const { target, root } of item.owners) {
        const known = outcomes.get(target) ?? emptyOutcome(target, false);
        if (root) {
          outcomes.set(target, { ...known, changes });
          radii.set(target, radiusOf(after));
        } else if (changes.length > 0) {
          const counts = labels.get(target) ?? new Map<string, number>();
          labels.set(target, counts);
          const inside = [...known.inside, { label: uniqueLabel(counts, item.element), changes }];
          outcomes.set(target, { ...known, inside });
        }
      }
    }
    // Every read comes before the first write, so the page lays out once and not once for each ring.
    const ringBeat = readRingBeat(this.#host.document);
    const plans = [...outcomes.keys()].map((target): RingPlan => ({
      color: target.color,
      radius: radii.get(target) ?? "",
      rect: target.element.getBoundingClientRect(),
    }));
    const beat = this.#beat;
    if (beat !== null) { for (const play of plays) this.#play(play.element, play.changes, beat); }
    for (const plan of plans) this.#ring(plan, ringBeat);
    return [...outcomes.values()].map((outcome) => ({ ...outcome, truncated }));
  }

  /**
   * Stops every running morph, leaving each element at the look the page gives it, and forgets
   * what was read for a swap that never finished.
   */
  stop(): void {
    this.#followed = [];
    for (const animation of this.#running) animation.cancel();
    this.#running.clear();
  }

  #play(element: Element, changes: readonly StyleChange[], beat: MorphBeat): void {
    if (typeof element.animate !== "function") return;
    const from: Record<string, string> = {};
    const to: Record<string, string> = {};
    for (const change of changes) {
      from[change.property] = change.before;
      to[change.property] = change.after;
    }
    const animation = element.animate([from, to], {
      duration: beat.duration,
      easing: beat.easing,
    });
    this.#track(animation);
  }

  #track(animation: Animation, done?: () => void): void {
    this.#running.add(animation);
    const end = (): void => {
      this.#running.delete(animation);
      done?.();
    };
    animation.addEventListener("finish", end);
    animation.addEventListener("cancel", end);
  }

  /**
   * Draws the ring of one target around its box at the new look: it fades in over `--duration-swap`,
   * then out over the same, and goes. It has the element's own corner radius. It is short enough
   * that it does not drift while the element's own change plays. A page without the tokens shows
   * no ring rather than one that stays.
   */
  #ring(plan: RingPlan, beat: RingBeat | null): void {
    const { rect } = plan;
    if ((rect.width === 0 && rect.height === 0) || beat === null) return;
    const ring = this.#host.document.createElement("div");
    ring.className = "morph-ring";
    ring.setAttribute("aria-hidden", "true");
    Object.assign(ring.style, {
      left: `${rect.x}px`,
      top: `${rect.y}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      ...(plan.radius === "" ? {} : { borderRadius: plan.radius }),
    });
    ring.style.setProperty("--morph-color", plan.color);
    this.#host.layer.append(ring);
    if (typeof ring.animate !== "function") return ring.remove();
    const leave = (): void => {
      const exit = ring.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: beat.exit,
        easing: beat.exitEasing,
      });
      this.#track(exit, () => ring.remove());
    };
    // Under reduced motion the ring is there at once and only leaves, which is the fade.
    if (this.#host.reduced()) return leave();
    const enter = ring.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: beat.enter,
      easing: beat.enterEasing,
      fill: "forwards",
    });
    this.#running.add(enter);
    enter.addEventListener("finish", () => {
      this.#running.delete(enter);
      leave();
    });
    enter.addEventListener("cancel", () => {
      this.#running.delete(enter);
      ring.remove();
    });
  }
}
