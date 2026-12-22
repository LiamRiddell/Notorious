/// <reference lib="dom" />
/**
 * @module
 * Gives the overlay's shadow tree the page's own style sheets (ADR-0618), so the kit's components
 * look exactly as they do in the app: the same type, spacing, radii, states and both themes. The
 * tokens already reach the tree through inheritance; the components' classes do not, because a
 * shadow tree is closed to the page's selectors. The sheets are copied as text into constructable
 * style sheets (or style elements where the browser has none) and copied again when the page
 * changes them, which the live loop does for every style edit.
 */

/**
 * The text of every style sheet the page holds, one entry for each sheet. A sheet the browser will
 * not let a script read (another origin) is skipped: it cannot be copied, and the page keeps it.
 */
export function pageSheetTexts(document: Document): string[] {
  const texts: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      texts.push(Array.from(sheet.cssRules, (rule) => rule.cssText).join("\n"));
    } catch (error) {
      // Only the browser's own refusal to read a sheet from another origin is expected here.
      if (!(error instanceof DOMException)) throw error;
    }
  }
  return texts;
}

/**
 * Rewrites the page's component rules so they match inside the overlay's shadow tree. The kit's
 * amendments are written against the page's root (`:root .nui-segmented-control__thumb`), and a
 * shadow tree has no root of its own, so copied as they are they match nothing: the sliding thumb
 * of a segmented control then drew as an empty slot beside its items. Inside the tree the host
 * stands where the root stands: a descendant of `:root` becomes a descendant of `:host`, a rule for
 * one theme of the root (`:root[data-theme="dark"] .x`) reads that attribute on the host's
 * ancestors, and the "motion is on" guard (`:root:not([data-reduced-motion]) .x`) holds, since the
 * overlay's own last rule stops every animation and transition when the app reduces motion. Rules
 * that define tokens (`:root { ... }`) and any other shape are left as they were, so the tokens the
 * host inherits from the page are never redefined here.
 *
 * @param text One style sheet's text.
 */
export function shadowSheetText(text: string): string {
  return text
    .replaceAll(/:root:not\(\[data-reduced-motion\]\)(?=\s+[.[*#:a-zA-Z])/g, ":host")
    .replaceAll(/:root(\[[^\]]+\])(?=\s+[.[*#:a-zA-Z])/g, ":host-context($1)")
    .replaceAll(/:root(?=\s+[.[*#:a-zA-Z])/g, ":host");
}

/**
 * Keeps a shadow root's copy of the page's style sheets current.
 */
export class PageStyles {
  readonly #document: Document;
  readonly #root: ShadowRoot;
  readonly #own: string;
  #observer: MutationObserver | null = null;
  #frame = 0;
  #elements: HTMLStyleElement[] = [];

  constructor(document: Document, root: ShadowRoot, own: string) {
    this.#own = own;
    this.#document = document;
    this.#root = root;
  }

  /**
   * Copies the sheets now and again after each change to the page's styles, one copy for each frame.
   */
  start(): void {
    this.copy();
    const head = this.#document.head;
    this.#observer = new MutationObserver(this.#schedule);
    this.#observer.observe(head, { childList: true, subtree: true, characterData: true });
  }

  /**
   * Stops watching the page.
   */
  stop(): void {
    this.#observer?.disconnect();
    this.#observer = null;
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
  }

  /**
   * Replaces the copy with the page's sheets as they are now.
   */
  copy(): void {
    // The overlay's own rules come last, so they win over the page's at equal weight.
    const texts = [...pageSheetTexts(this.#document).map(shadowSheetText), this.#own];
    if (typeof CSSStyleSheet === "function" && "adoptedStyleSheets" in this.#root) {
      const sheets = texts.map((text) => {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(text);
        return sheet;
      });
      this.#root.adoptedStyleSheets = sheets;
      return;
    }
    for (const element of this.#elements) element.remove();
    this.#elements = texts.map((text) => {
      const element = this.#document.createElement("style");
      element.textContent = text;
      return element;
    });
    this.#root.prepend(...this.#elements);
  }

  readonly #schedule = (): void => {
    if (this.#frame !== 0) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = 0;
      this.copy();
    });
  };
}
