/// <reference lib="dom" />
/**
 * @module
 * The thumbnails of the design view's option rows (ADR-0646): each row shows the picked element
 * wearing one look, drawn small enough to see every option at once without covering the page.
 *
 * Each thumbnail is a copy of the element, made as `sideBySideCopy.ts` makes it (imported into an
 * inert document and cleaned there, so nothing in it can run) and drawn in a shadow root of its own
 * with the page's style rules copied in. The variation's rules are added to the copy of a variation,
 * and the copy wears the same `data-nv` scope and kit data attributes the live element wears for it.
 * The copy sits centered in a fixed cell, scaled down to fit and never scaled up past 1, so a wide
 * element is never cropped. The live element on the page stays the exact preview; a thumbnail is a
 * close likeness that is drawn again whenever the element or the page's styles change.
 *
 * The same copies answer a second question: whether a look differs from another at all. A probe
 * draws a look off screen and reads the computed styles of the copy and everything in it, so a
 * variation that changes nothing visible, or that looks like another one, is told apart without
 * running a transition on the page.
 */
import { isSafeSheet } from "../variations.ts";
import { COPY_NODE_LIMIT, copyOf, copyRefusal, countNodes, pageRules } from "./sideBySideCopy.ts";
import { shadowSheetText } from "./kit/pageStyles.ts";

/**
 * What one thumbnail wears: the variation's scope (null for the original) and the kit data
 * attributes, the element's own values and the variation's.
 */
export interface ThumbnailLook {
  readonly scope: string | null;
  readonly original: ReadonlyMap<string, string>;
  readonly worn: ReadonlyMap<string, string>;
}

/**
 * What a set of thumbnails needs.
 */
export interface ThumbnailParts {
  readonly document: Document;
  /**
   * Where the off screen probe is drawn: the overlay's shadow root.
   */
  readonly mount: ParentNode;
  readonly target: Element;
  /**
   * The round's variation rules, each scoped to a `data-nv` value.
   */
  readonly css: string;
  /**
   * The sheet the live element wears, which the copies leave out.
   */
  readonly exclude: CSSStyleSheet | null;
  /**
   * Attributes the preview itself writes on the target, whose changes are not a change of the element.
   */
  readonly ownAttributes: () => ReadonlySet<string>;
  /**
   * Called once when the thumbnails could no longer be true: the element was replaced on the page or
   * grew past what a copy takes. The reason is plain words.
   */
  readonly lost: (reason: string) => void;
}

/**
 * What opening answers: the set, or why there is none.
 */
export type ThumbnailOpening =
  | { readonly ok: true; readonly set: ThumbnailSet }
  | { readonly ok: false; readonly reason: string };

/**
 * How often a thumbnail is drawn again at most, whatever the element does in between.
 */
export const THUMBNAIL_REDRAW_MILLISECONDS = 250;

/**
 * The padding kept inside a cell around the copy, in pixels.
 */
export const THUMBNAIL_PADDING = 6;

/**
 * The properties a look is compared by.
 */
const LOOK_PROPERTIES: readonly string[] = [
  "color",
  "background-color",
  "background-image",
  "border-top-color",
  "border-top-style",
  "border-top-width",
  "border-radius",
  "box-shadow",
  "outline-color",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "margin-top",
  "margin-left",
  "gap",
  "font-family",
  "font-size",
  "font-weight",
  "line-height",
  "letter-spacing",
  "text-transform",
  "text-decoration-line",
  "text-align",
  "display",
  "flex-direction",
  "align-items",
  "justify-content",
  "opacity",
];

/**
 * The most nodes of a copy a look is compared over.
 */
const COMPARED_NODES = 80;

/**
 * Opens the thumbnails, or says why they cannot be drawn.
 */
export function openThumbnails(parts: ThumbnailParts): ThumbnailOpening {
  const { target } = parts;
  const refusal = copyRefusal(target.localName, target.querySelectorAll("*").length + 1);
  if (refusal !== null) {
    return { ok: false, reason: `The thumbnails are not available: ${refusal}.` };
  }
  if (!isSafeSheet(parts.css)) {
    return {
      ok: false,
      reason: "The thumbnails are not available: the styles could not be checked.",
    };
  }
  try {
    return { ok: true, set: new ThumbnailSet(parts) };
  } catch (error) {
    // A browser that will not build a shadow root or a constructable sheet gives the same answer.
    if (!(error instanceof DOMException || error instanceof TypeError)) throw error;
    return { ok: false, reason: "The thumbnails are not available in this browser." };
  }
}

/**
 * One drawn thumbnail: its cell, the look it wears and what stops it following its cell's size.
 */
interface Drawn {
  readonly host: HTMLElement;
  look: ThumbnailLook;
  readonly watcher: ResizeObserver;
}

/**
 * A constructable sheet of `css`, which every thumbnail adopts so it is parsed once.
 */
function sharedSheet(css: string): CSSStyleSheet {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  return sheet;
}

/**
 * Makes a copy wear `look`: the scope on a variation, and the kit data attributes the copy carries
 * set to the element's own values and then to the variation's.
 */
export function wearLook(copy: Element, look: ThumbnailLook): void {
  if (look.scope !== null) copy.setAttribute("data-nv", look.scope);
  else copy.removeAttribute("data-nv");
  for (const [attribute, value] of look.original) {
    if (copy.hasAttribute(attribute)) copy.setAttribute(attribute, value);
  }
  for (const [attribute, value] of look.worn) {
    if (copy.hasAttribute(attribute)) copy.setAttribute(attribute, value);
  }
}

/**
 * The thumbnails of one round on one element.
 */
export class ThumbnailSet {
  readonly #parts: ThumbnailParts;
  readonly #drawn = new Set<Drawn>();
  readonly #observers: MutationObserver[] = [];
  readonly #variationSheet: CSSStyleSheet;
  #pageSheet: CSSStyleSheet;
  #sheetsChanged = false;
  #closed = false;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #lastDraw = 0;
  #probe: HTMLElement | null = null;

  constructor(parts: ThumbnailParts) {
    this.#parts = parts;
    this.#pageSheet = sharedSheet(
      shadowSheetText(pageRules(parts.document, parts.exclude).css),
    );
    this.#variationSheet = sharedSheet(parts.css);
    this.#watch();
  }

  /**
   * Draws the element wearing `look` into `host`, which must be an element the caller owns, and
   * answers the function that stops drawing there. Every copy shares one scale that fits the largest.
   */
  mount(host: HTMLElement, look: ThumbnailLook): () => void {
    const watcher = new ResizeObserver(() => this.#fitAll());
    const drawn: Drawn = { host, look, watcher };
    this.#drawn.add(drawn);
    this.#draw(drawn);
    watcher.observe(host);
    return () => {
      watcher.disconnect();
      this.#drawn.delete(drawn);
      host.shadowRoot?.replaceChildren();
    };
  }

  /**
   * A text that is the same for two looks exactly when the element looks the same wearing either: the
   * computed look of the copy and everything in it, and its size. Drawn off screen.
   */
  appearance(look: ThumbnailLook): string {
    const probe = this.#probeHost();
    const shadow = probe.shadowRoot;
    if (shadow === null) return "";
    const drawn = this.#copyInto(shadow, look);
    const view = this.#parts.document.defaultView;
    if (view === null || drawn === null) return "";
    const nodes = [drawn, ...drawn.querySelectorAll("*")].slice(0, COMPARED_NODES);
    const lines = nodes.map((node) => {
      const style = view.getComputedStyle(node);
      const box = node.getBoundingClientRect();
      const values = LOOK_PROPERTIES.map((name) => style.getPropertyValue(name));
      return `${node.localName}|${Math.round(box.width)}x${Math.round(box.height)}|${
        values.join("|")
      }`;
    });
    shadow.replaceChildren();
    return lines.join("\n");
  }

  /**
   * Stops following the element and takes the probe away; each mounted thumbnail is left to its owner.
   */
  close(): void {
    this.#closed = true;
    clearTimeout(this.#timer);
    for (const observer of this.#observers) observer.disconnect();
    this.#observers.length = 0;
    this.#probe?.remove();
    this.#probe = null;
    for (const drawn of this.#drawn) drawn.watcher.disconnect();
    this.#drawn.clear();
  }

  /**
   * The off screen host the looks are compared in, made on first use.
   */
  #probeHost(): HTMLElement {
    if (this.#probe !== null) return this.#probe;
    const probe = this.#parts.document.createElement("div");
    probe.setAttribute("aria-hidden", "true");
    probe.inert = true;
    probe.style.cssText =
      "position:fixed;left:-10000px;top:0;width:1200px;visibility:hidden;pointer-events:none;contain:layout style;";
    probe.attachShadow({ mode: "open" });
    this.#parts.mount.append(probe);
    this.#probe = probe;
    return probe;
  }

  /**
   * Replaces what `shadow` holds with a copy wearing `look`, framed to hold the element's width, and
   * answers the copy, or null when it could not be made.
   */
  #copyInto(shadow: ShadowRoot, look: ThumbnailLook): Element | null {
    const { document, target } = this.#parts;
    const { root, copy } = copyOf(target, document);
    copy.setAttribute("data-nv-copy", "");
    wearLook(copy, look);
    shadow.adoptedStyleSheets = look.scope === null
      ? [this.#pageSheet]
      : [this.#pageSheet, this.#variationSheet];
    const fit = document.createElement("div");
    fit.setAttribute("data-nv-fit", "");
    fit.style.cssText =
      "position:absolute;left:50%;top:50%;width:max-content;transform:translate(-50%,-50%);transform-origin:center center;";
    fit.append(root);
    shadow.replaceChildren(fit);
    return copy;
  }

  #draw(drawn: Drawn): void {
    const shadow = drawn.host.shadowRoot ?? drawn.host.attachShadow({ mode: "open" });
    this.#copyInto(shadow, drawn.look);
    this.#fitAll();
    this.#lastDraw = performance.now();
  }

  /**
   * Scales every copy by one shared factor: the smallest that fits the largest copy in its cell, with
   * a little room around it and never up past 1. A look that makes the element bigger or smaller
   * therefore shows it, instead of every copy being stretched to the same size.
   */
  #fitAll(): void {
    let scale = 1;
    const measured: HTMLElement[] = [];
    for (const { host } of this.#drawn) {
      const fit = host.shadowRoot?.querySelector<HTMLElement>("[data-nv-fit]");
      if (fit === null || fit === undefined) continue;
      measured.push(fit);
      const room = {
        width: host.clientWidth - THUMBNAIL_PADDING * 2,
        height: host.clientHeight - THUMBNAIL_PADDING * 2,
      };
      if (fit.offsetWidth > 0 && fit.offsetHeight > 0 && room.width > 0 && room.height > 0) {
        scale = Math.min(scale, room.width / fit.offsetWidth, room.height / fit.offsetHeight);
      }
    }
    for (const fit of measured) fit.style.transform = `translate(-50%, -50%) scale(${scale})`;
  }

  /**
   * Follows the element and the page's style sheets. Every change only asks for a redraw, which is
   * throttled, so a burst of style and class changes costs one redraw.
   */
  #watch(): void {
    const { document, target } = this.#parts;
    const element = new MutationObserver((records) => {
      // The preview's own attribute changes are not a change of the element.
      const own = this.#parts.ownAttributes();
      const changed = records.some((record) =>
        record.attributeName === null ? true : record.target !== target ||
          !(record.attributeName === "data-nv" || own.has(record.attributeName))
      );
      if (changed) this.#again();
    });
    element.observe(target, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
    const sheets = new MutationObserver(() => {
      this.#sheetsChanged = true;
      this.#again();
    });
    sheets.observe(document.head, { subtree: true, childList: true, characterData: true });
    const parent = target.parentElement;
    if (parent !== null) element.observe(parent, { childList: true });
    this.#observers.push(element, sheets);
  }

  #again(): void {
    if (this.#closed || this.#timer !== undefined) return;
    const wait = Math.max(0, THUMBNAIL_REDRAW_MILLISECONDS - (performance.now() - this.#lastDraw));
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      this.#redraw();
    }, wait);
  }

  /**
   * Checks the element is still one a copy can take, then draws every thumbnail again. An element that
   * was replaced or grew too big ends the thumbnails with a plain reason, never a stale copy.
   */
  #redraw(): void {
    if (this.#closed) return;
    const { target, document, exclude } = this.#parts;
    if (!target.isConnected) {
      return this.#end("The element was replaced on the page, so the thumbnails were closed.");
    }
    const refusal = copyRefusal(target.localName, countNodes(target, COPY_NODE_LIMIT));
    if (refusal !== null) return this.#end(`The thumbnails were closed: ${refusal}.`);
    if (this.#sheetsChanged) {
      this.#sheetsChanged = false;
      this.#pageSheet = sharedSheet(shadowSheetText(pageRules(document, exclude).css));
    }
    for (const drawn of this.#drawn) this.#draw(drawn);
  }

  #end(reason: string): void {
    this.close();
    this.#parts.lost(reason);
  }
}
