/// <reference lib="dom" />
/**
 * @module
 * The pins: one numbered mark for each comment, drawn on the element the comment was made on, or
 * at the saved box when the element is gone. Each pin is built once and moved afterward, so a pin
 * that has focus keeps it and a working pin's pulse does not restart on a scroll. Finding an
 * element again is cached between page changes, so a scroll pass never reads the page's text.
 */
import { ArgumentError } from "@notorious/validation/errors";
import { STYLE_SWAP_AFTER_EVENT, STYLE_SWAP_BEFORE_EVENT } from "../../devLive/styleSwapEvents.ts";
import type { FeedbackCapture, FeedbackView } from "../schema.ts";
import { confirmsCapture } from "./anchor.ts";
import { SOURCE_ATTRIBUTE } from "./describe.ts";
import { placeOfItem } from "./canvasItems.ts";
import { wordsOf } from "./describe.ts";
import { type MorphTarget, StyleMorph } from "./morph.ts";
import { tone } from "./overlayHelpers.ts";
import { actionButton } from "./parts.ts";
import { pickByWords, pinState, type Rectangle } from "./placement.ts";
import type { StyleDiffStore, TokenIndexes } from "./styleDiff.ts";
import { threadColorAttribute } from "./threadColor.ts";
import { awaitingRunAnyway } from "./threadModel.ts";
import { ChromeBoxes, type PinRequest, planPins } from "./pinPlan.ts";
import { groupCountLabel, groupPins, groupState, type PlacedPin } from "./pinGroups.ts";

/**
 * The pin's size in pixels and where it sits against the element's top start corner: its box ends
 * one gap above the corner (`space-2`, wider than the pulse and the waiting ring, so the pin never
 * touches the element's corner or its words) and starts a little before it, as the style sheet's
 * margins say. Threads on one element share one pin (see `groupPins`), so no pin sits on another.
 * The pin keeps this size in pixels at every zoom: it is placed in window pixels and never scaled.
 */
export const PIN = { size: 24, above: 32, before: 8, edge: 4, step: 28 } as const;

/**
 * Where a pin sits: the pin's own box, the element's box, and whether the element was found.
 */
export interface PinSpot {
  readonly pin: Rectangle;
  readonly element: Rectangle;
  readonly missing: boolean;
}

interface Candidate {
  readonly candidate: Element;
  readonly words: string;
}

/**
 * The part of the page the finder reads.
 */
export interface PageQuery {
  querySelector(selectors: string): Element | null;
  querySelectorAll(selectors: string): Iterable<Element>;
}

/**
 * Finds the element a comment was made on, again: by its selector, else the one element of the same
 * tag with the same words. A selector or tag the browser cannot read finds nothing and is handed to
 * the page's watchdog once for each comment (safe facts only, never the stored text), not on every
 * scroll pass. The words of each tag are read once and kept until `invalidate`.
 */
export class ElementFinder {
  readonly #page: PageQuery;
  readonly #report: (error: unknown) => void;
  readonly #candidates = new Map<string, readonly Candidate[]>();
  readonly #reported = new Set<string>();
  readonly #verdicts = new Map<string, WeakMap<Element, boolean>>();

  constructor(page: PageQuery, report: (error: unknown) => void) {
    this.#page = page;
    this.#report = report;
  }

  /**
   * Forgets the words read from the page; called when the page changes, never on a scroll.
   */
  invalidate(): void {
    this.#candidates.clear();
    this.#verdicts.clear();
  }

  /**
   * The element of `view`, or null when it is gone, when nothing confirms a candidate as the
   * element the comment was made on, when two share its words, or when its stored selector or tag
   * cannot be read. A selector that now selects a stranger (a loose one, after the page moved to
   * another view) finds nothing; see `confirmsAnchor`.
   */
  find(view: FeedbackView): Element | null {
    const capture = view.capture;
    if (capture === undefined) return null;
    for (const found of this.#bySelector(view.id, capture.element.selector)) {
      if (this.#confirms(view.id, found, capture)) return found;
    }
    const hinted = this.#byWords(view.id, capture);
    return hinted !== null && this.#confirms(view.id, hinted, capture) ? hinted : null;
  }

  /**
   * Every element the stored selector selects, in document order; none when the browser cannot read it.
   */
  #bySelector(id: string, selector: string): readonly Element[] {
    try {
      return [...this.#page.querySelectorAll(selector)];
    } catch (error) {
      // A selector the browser cannot parse finds nothing; the words are tried next.
      this.#fail(error, id, "selector", selector.length);
      return [];
    }
  }

  /**
   * The one element of the stored tag with the stored words, narrowed on a dev build to the file the
   * element was written in (a hint only: a line moves when code is added above it).
   */
  #byWords(id: string, capture: FeedbackCapture): Element | null {
    const element = capture.element;
    const wanted = element.name ?? element.snippet;
    const all = this.#wordsOfTag(id, element.tag);
    const written = capture.source;
    if (written !== undefined) {
      const inFile = all.filter((entry) =>
        entry.candidate.getAttribute(SOURCE_ATTRIBUTE)?.startsWith(`${written.file}:`) === true
      );
      const exact = inFile.filter((entry) =>
        entry.candidate.getAttribute(SOURCE_ATTRIBUTE) ===
          `${written.file}:${written.line}:${written.column}`
      );
      const hinted = exact.length === 1 ? exact[0] : pickByWords(inFile, wanted);
      if (hinted !== null && hinted !== undefined) return hinted.candidate;
    }
    return pickByWords(all, wanted)?.candidate ?? null;
  }

  /**
   * Whether `found` is the element of the capture, read once for each element until the page changes.
   */
  #confirms(id: string, found: Element, capture: FeedbackCapture): boolean {
    let known = this.#verdicts.get(id);
    if (known === undefined) {
      known = new WeakMap();
      this.#verdicts.set(id, known);
    }
    const earlier = known.get(found);
    if (earlier !== undefined) return earlier;
    const verdict = confirmsCapture(found, capture);
    known.set(found, verdict);
    return verdict;
  }

  #wordsOfTag(id: string, tag: string): readonly Candidate[] {
    const known = this.#candidates.get(tag);
    if (known !== undefined) return known;
    let read: readonly Candidate[] = [];
    try {
      read = [...this.#page.querySelectorAll(tag)].map((candidate) => ({
        candidate,
        words: candidate.getAttribute("aria-label") ?? wordsOf(candidate),
      }));
    } catch (error) {
      // A tag that is not a name (a corrupt or hostile entry) matches nothing.
      this.#fail(error, id, "tag", tag.length);
    }
    this.#candidates.set(tag, read);
    return read;
  }

  /**
   * Hands a failure the browser raised to the watchdog, once for each comment and part.
   */
  #fail(error: unknown, id: string, part: "selector" | "tag", length: number): void {
    if (!(error instanceof DOMException)) throw error;
    const key = `${id}:${part}`;
    if (this.#reported.has(key)) return;
    this.#reported.add(key);
    this.#report(
      new ArgumentError({
        message: `a stored ${part} for a comment pin cannot be read by the browser`,
        context: { part, length },
        cause: error,
      }),
    );
  }
}

/**
 * The pin's left edge on the window, for the pin in place `slot` along an element that starts at
 * `elementX`: the first is kept whole inside the window, the others lie a step apart from it, toward
 * the window's start when the end has no room, so a crowd keeps its pins from covering each other.
 */
export function pinLeft(elementX: number, slot: number, windowWidth: number): number {
  const lowest = PIN.before + PIN.edge;
  const highest = windowWidth - PIN.size + PIN.before - PIN.edge;
  const base = Math.min(Math.max(elementX, lowest), Math.max(lowest, highest));
  const along = base + slot * PIN.step;
  return along <= highest ? along : Math.max(lowest, base - slot * PIN.step);
}

/**
 * Where the pin goes when there is no room above its element: inside the element's own box at its
 * top end corner, kept whole inside the window, with `slot` steps toward the start for a pin set
 * beside another. It never leaves the element, so it cannot cover a neighbor's words.
 */
export function pinInside(
  element: Rectangle,
  slot: number,
  window: { readonly width: number; readonly height: number },
): Rectangle {
  const right = element.x + element.width - PIN.size - PIN.edge - slot * PIN.step;
  const x = Math.min(
    Math.max(right, PIN.edge),
    Math.max(PIN.edge, window.width - PIN.size - PIN.edge),
  );
  const y = Math.min(
    Math.max(element.y + PIN.edge, PIN.edge),
    Math.max(PIN.edge, window.height - PIN.size - PIN.edge),
  );
  return { x, y, width: PIN.size, height: PIN.size };
}

/**
 * The layer of pins.
 */
export class PinLayer {
  readonly element: HTMLElement;
  readonly #document: Document;
  readonly #byId = new Map<string, HTMLButtonElement>();
  /**
   * The threads sharing each thread's pin at the last pass, newest first; absent for a pin alone.
   */
  #groups = new Map<string, readonly string[]>();
  readonly #finder: ElementFinder;
  readonly #chrome: ChromeBoxes;
  /**
   * Where each pin was last drawn, by thread, so a card opened beside a pin finds it where it is.
   */
  #plan = new Map<string, Rectangle>();
  readonly #morph: StyleMorph;
  readonly #status: HTMLElement;
  readonly #diffs: StyleDiffStore | undefined;
  #stopSwaps: (() => void) | null = null;
  #beforeTokens: TokenIndexes | null = null;
  #views: readonly FeedbackView[] = [];

  constructor(
    document: Document,
    element: HTMLElement,
    options: { readonly reduced?: () => boolean; readonly diffs?: StyleDiffStore } = {},
  ) {
    this.#document = document;
    this.element = element;
    this.#diffs = options.diffs;
    this.#finder = new ElementFinder(document, (error) => reportError(error));
    this.#chrome = new ChromeBoxes(document);
    // The page's words move with a scroll or a resize, never with the board's camera.
    const forget = (): void => this.#chrome.invalidate();
    document.defaultView?.addEventListener("scroll", forget, { capture: true, passive: true });
    document.defaultView?.addEventListener("resize", forget, { passive: true });
    this.#morph = new StyleMorph({
      document,
      layer: element,
      reduced: options.reduced ?? (() => false),
    });
    // The region is on the page before its words change, so a screen reader announces the change.
    this.#status = document.createElement("div");
    this.#status.className = "visually-hidden";
    this.#status.setAttribute("role", "status");
    element.append(this.#status);
  }

  /**
   * Follows the page's style swaps on `view`: the element of each comment moves from its old look
   * to its new one with a ring in the pin's color (see `StyleMorph`). It ends the following it
   * began before, and any morph still running; `null` only ends. A failure of either side of a
   * swap goes to the page's watchdog and never touches the swap itself.
   */
  watchStyleSwaps(view: Window | null): void {
    this.#stopSwaps?.();
    this.#stopSwaps = null;
    if (view === null) return;
    const guarded = (step: () => void) => (): void => {
      try {
        step();
      } catch (error) {
        // The morph is a nicety: its failure is reported and the page keeps its new style.
        this.#morph.stop();
        reportError(error);
      }
    };
    const before = guarded(() => {
      // Cleared first, so the same words said again are announced again.
      this.#status.textContent = "";
      const targets = this.#targets();
      // The lookup of the page as it is before the swap names the old side of every change.
      this.#beforeTokens = targets.length === 0
        ? null
        : this.#diffs?.tokens.read(this.#document) ?? null;
      this.#morph.begin(targets);
    });
    const after = guarded(() => {
      // The page's style sheets changed, so the lookup of tokens is read again for the new side.
      this.#diffs?.tokens.stale();
      const changed = this.#morph.finish();
      for (const outcome of changed) {
        this.#diffs?.record(outcome.id, outcome, outcome.element, this.#beforeTokens ?? undefined);
      }
      this.#beforeTokens = null;
      // A swap that only undid an earlier one changed nothing to announce.
      const shown = changed.filter((outcome) => outcome.changes.length + outcome.inside.length > 0);
      if (shown.length > 0) {
        this.#status.textContent = `The style changed on ${shown.length} ${
          shown.length === 1 ? "element" : "elements"
        } you commented on.`;
      }
    });
    view.addEventListener(STYLE_SWAP_BEFORE_EVENT, before);
    view.addEventListener(STYLE_SWAP_AFTER_EVENT, after);
    this.#stopSwaps = () => {
      view.removeEventListener(STYLE_SWAP_BEFORE_EVENT, before);
      view.removeEventListener(STYLE_SWAP_AFTER_EVENT, after);
      this.#morph.stop();
    };
  }

  /**
   * The color of a thread's pin: its thread color when the page gives one, else the color the pin
   * shows now. The ring is always this color.
   */
  #colorOf(id: string): string {
    const pin = this.#byId.get(id);
    if (pin === undefined) return "var(--ring)";
    const style = this.#document.defaultView?.getComputedStyle(pin);
    const own = style?.getPropertyValue("--thread-color").trim() ?? "";
    return own !== "" ? own : style?.color ?? "var(--ring)";
  }

  /**
   * What a swap follows: the element of every comment, the thread whose pin has focus first and
   * then the newest, so the cap leaves out the oldest.
   */
  #targets(): readonly MorphTarget[] {
    const root = this.element.getRootNode();
    const focused = root instanceof ShadowRoot ? root.activeElement : null;
    const ordered = [...this.#views].sort((first, second) =>
      Number(this.#byId.get(second.id) === focused) -
        Number(this.#byId.get(first.id) === focused) ||
      second.number - first.number
    );
    const targets: MorphTarget[] = [];
    for (const view of ordered) {
      const element = this.resolve(view);
      if (element !== null) {
        targets.push({ id: view.id, element, color: this.#colorOf(view.id) });
      }
    }
    return targets;
  }

  /**
   * Forgets the words read from the page; called when the page changes, never on a scroll.
   */
  invalidate(): void {
    this.#finder.invalidate();
    this.#chrome.invalidate();
  }

  /**
   * The pin of an item, when it is drawn.
   */
  pinOf(id: string): HTMLElement | undefined {
    // A thread inside a group has no pin of its own; the group's pin stands for it.
    const lead = this.#groups.get(id)?.[0] ?? id;
    return this.#byId.get(lead);
  }

  /**
   * Finds the element a comment was made on, again (see `ElementFinder`). A comment on an item
   * the canvas draws has no element of its own: it finds null, and `spot` asks the board.
   */
  resolve(view: FeedbackView): Element | null {
    return view.capture?.item === undefined ? this.#finder.find(view) : null;
  }

  /**
   * The thread ids drawn as one pin with `id`, newest first, or null when its pin stands alone.
   */
  groupOf(id: string): readonly string[] | null {
    return this.#groups.get(id) ?? null;
  }

  /**
   * Where the pin of `view` goes, kept whole inside the window, and whether its element is gone.
   * `slot` moves it along the element's edge, for a pin set beside another.
   */
  spot(view: FeedbackView, window: { width: number; height: number }, slot = 0): PinSpot {
    const onCanvas = view.capture?.item !== undefined;
    const found = this.resolve(view);
    // An item the canvas draws is asked of the board by its id: it follows the camera, and an item
    // that was deleted since is gone like an element that left the page.
    const placed = onCanvas ? placeOfItem(this.#document, view) : null;
    const saved = view.capture?.element.box ?? { x: 0, y: 0, width: 0, height: 0 };
    const rect = (onCanvas ? placed?.screen : found?.getBoundingClientRect()) ?? saved;
    const element = { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    const clamp = (value: number, low: number, high: number): number =>
      Math.min(Math.max(value, low), Math.max(low, high));
    const lead = this.#groups.get(view.id)?.[0] ?? view.id;
    const left = pinLeft(element.x, slot, window.width);
    const top = clamp(element.y, PIN.above + PIN.edge, window.height - PIN.edge);
    const above = { x: left - PIN.before, y: top - PIN.above, width: PIN.size, height: PIN.size };
    // The place the last pass chose (see `planPins`), else the plain one above the element.
    return {
      pin: slot === 0 ? this.#plan.get(lead) ?? above : above,
      element,
      missing: onCanvas ? placed === null : found === null,
    };
  }

  /**
   * Draws a pin for every comment: new ones are made, kept ones move, gone ones are removed. The
   * threads on one element share one pin (see `groupPins`): the newest thread's pin shows the count
   * and the others are hidden, so thirty threads never stack thirty pins.
   */
  render(items: readonly FeedbackView[], window: { width: number; height: number }): void {
    const live = new Set<string>();
    this.#views = items;
    const spots = new Map<string, PinSpot>();
    const placed: PlacedPin[] = [];
    for (const view of items) {
      if (view.kind === "message") continue;
      live.add(view.id);
      const pin = this.#byId.get(view.id) ?? this.#make(view);
      const spot = this.spot(view, window);
      // A pin whose element is not on this screen is hidden, not left over live content at the
      // place the element once had. A canvas item that was deleted keeps its dashed pin.
      pin.hidden = spot.missing && view.capture?.item === undefined;
      if (pin.hidden) {
        pin.dataset["missing"] = "true";
        // A diff of an element the page lost is about nothing, so it goes with the element.
        this.#diffs?.forget(view.id);
        continue;
      }
      spots.set(view.id, spot);
      const where = `${Math.round(spot.element.x)}:${Math.round(spot.element.y)}`;
      placed.push({ id: view.id, number: view.number, where });
    }
    const groups = groupPins(placed);
    this.#groups = new Map(
      groups.flatMap((group) => group.ids.map((id) => [id, group.ids] as const)),
    );
    this.#plan = this.#planned(items, spots, window);
    for (const view of items) {
      const spot = spots.get(view.id);
      const pin = this.#byId.get(view.id);
      if (spot === undefined || pin === undefined) continue;
      const place = this.#plan.get(view.id);
      const lead = (this.#groups.get(view.id)?.[0] ?? view.id) === view.id;
      // A pin whose element is wholly off the window has no place and is not drawn.
      pin.hidden = lead && place === undefined;
      if (pin.hidden) continue;
      this.#draw(view, pin, { ...spot, pin: place ?? spot.pin });
      const members = this.#groups.get(view.id);
      if (members !== undefined) this.#groupDraw(view, pin, members, items);
    }
    for (const [id, pin] of this.#byId) {
      if (live.has(id)) continue;
      pin.remove();
      this.#byId.delete(id);
      this.#diffs?.forget(id);
    }
  }

  /**
   * The place of every pin that is drawn: one for each thread alone and for the lead of a group, chosen
   * together so that none covers the page's words, its controls or another pin.
   */
  #planned(
    items: readonly FeedbackView[],
    spots: ReadonlyMap<string, PinSpot>,
    window: { width: number; height: number },
  ): Map<string, Rectangle> {
    const requests: PinRequest[] = [];
    for (const view of items) {
      const spot = spots.get(view.id);
      if (spot === undefined || (this.#groups.get(view.id)?.[0] ?? view.id) !== view.id) continue;
      const onCanvas = view.capture?.item !== undefined;
      requests.push({
        id: view.id,
        element: spot.element,
        own: onCanvas ? null : this.resolve(view),
        onCanvas,
      });
    }
    return planPins(
      requests,
      window,
      PIN,
      (pin, own, ownContentCounts) => this.#chrome.covers(pin, own, ownContentCounts),
    );
  }

  /**
   * Moves one pin to its spot and gives it its thread's state and color.
   */
  #draw(view: FeedbackView, pin: HTMLButtonElement, spot: PinSpot): void {
    // A diff of an element the page lost is about nothing, so it goes with the element.
    if (spot.missing) this.#diffs?.forget(view.id);
    pin.style.left = `${spot.pin.x + PIN.before}px`;
    pin.style.top = `${spot.pin.y + PIN.above}px`;
    pin.style.background = `var(--tone-${tone(view.status)}-bg)`;
    pin.style.color = `var(--tone-${tone(view.status)}-fg)`;
    pin.title = spot.missing
      ? `${view.number}: ${view.status}, the element is no longer on this page`
      : `${view.number}: ${view.status}`;
    pin.textContent = String(view.number);
    pin.dataset["threadColor"] = threadColorAttribute(view.number);
    pin.dataset["state"] = pinState(view.status, awaitingRunAnyway(view));
    delete pin.dataset["group"];
    if (spot.missing) pin.dataset["missing"] = "true";
    else delete pin.dataset["missing"];
  }

  /**
   * Turns the pin of a group's newest thread into the group's pin, and hides the others.
   */
  #groupDraw(
    view: FeedbackView,
    pin: HTMLButtonElement,
    members: readonly string[],
    items: readonly FeedbackView[],
  ): void {
    if (members[0] !== view.id) {
      pin.hidden = true;
      pin.dataset["grouped"] = "true";
      return;
    }
    delete pin.dataset["grouped"];
    const states = items.filter((item) => members.includes(item.id)).map((item) =>
      pinState(item.status, awaitingRunAnyway(item))
    );
    pin.textContent = groupCountLabel(members.length);
    pin.dataset["group"] = String(members.length);
    pin.dataset["state"] = groupState(states);
    pin.dataset["threadColor"] = "neutral";
    pin.style.background = "var(--tone-neutral-bg)";
    pin.style.color = "var(--tone-neutral-fg)";
    pin.title = `${members.length} threads on this element`;
    pin.setAttribute("aria-label", pin.title);
  }

  #make(view: FeedbackView): HTMLButtonElement {
    const pin = actionButton(this.#document, "show-thread", String(view.number), "pin", view.id);
    this.#byId.set(view.id, pin);
    this.element.append(pin);
    return pin;
  }
}
