/// <reference lib="dom" />
/**
 * @module
 * The files card (#1739, design specification 4.22): while files are dragged over the board a wash
 * of `selection-fill` covers the visible board and a card at its middle says what each file will
 * become, "Drop to add 2 pictures and 1 spreadsheet as stickies", so a person knows before letting go. A browser
 * tells a page only each dragged file's kind and its type while the drag is over it, never its name
 * or bytes, so the card says what the types say: a picture type is a picture, a table type a table,
 * a text type a note; a file whose type is empty or unknown is "to check", since the drop reads its
 * name and bytes before it says it cannot be added.
 *
 * ```mermaid
 * flowchart LR
 *   OVER["dragover with files"] --> SUMMARY["summarizeDrag: pictures, tables, notes, to check"]
 *   SUMMARY --> WORDS["dropCardText: Drop to add 2 pictures and 1 spreadsheet as stickies"]
 *   WORDS --> CARD["DropCard over the board"]
 *   LEAVE["leave, drop, or no files"] --> GONE["card fades out"]
 * ```
 */
import { DURATION, EASING } from "@notorious/ui/motion";
import { prefersReducedMotion } from "./foldMotion.ts";
import { type Translate, translate as say } from "./language.ts";

/**
 * One item a drag carries, as a browser tells it before the drop.
 */
export interface DraggedItem {
  readonly kind: string;
  readonly type: string;
}

/**
 * What the dragged files will become, as many of each.
 */
export interface DragSummary {
  readonly pictures: number;
  readonly tables: number;
  readonly notes: number;
  readonly unknown: number;
}

/**
 * The most items counted, so a drag of a hostile number of files costs a bounded read.
 */
export const MOST_COUNTED = 1_000;

/**
 * The picture types the board adds as images.
 */
const PICTURE_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

/**
 * The types of a file that is a table of cells.
 */
const TABLE_TYPES: ReadonlySet<string> = new Set(["text/csv", "text/tab-separated-values"]);

/**
 * The types of a file that is text the board adds as a note.
 */
const NOTE_TYPES: ReadonlySet<string> = new Set(["text/markdown", "text/plain"]);

/**
 * What the files a drag carries will become, read from the types alone; nothing for a drag with no
 * files in it (text and links are the board's own and say nothing here).
 */
export function summarizeDrag(items: ArrayLike<unknown> | undefined): DragSummary {
  const counts = { pictures: 0, tables: 0, notes: 0, unknown: 0 };
  const length = Math.min(items?.length ?? 0, MOST_COUNTED);
  for (let at = 0; at < length; at++) {
    // An item is data from the browser: anything that is not an object with a file's kind is skipped.
    const item: unknown = items?.[at];
    if (typeof item !== "object" || item === null || Reflect.get(item, "kind") !== "file") continue;
    const type = String(Reflect.get(item, "type")).toLowerCase();
    if (PICTURE_TYPES.has(type)) counts.pictures++;
    else if (TABLE_TYPES.has(type)) counts.tables++;
    else if (NOTE_TYPES.has(type)) counts.notes++;
    else counts.unknown++;
  }
  return counts;
}

/**
 * Whether the summary holds any file.
 */
function hasFiles(summary: DragSummary): boolean {
  return summary.pictures + summary.tables + summary.notes + summary.unknown > 0;
}

/**
 * What the card says for a summary, "Drop to add 2 pictures and 1 spreadsheet as stickies", or null when the drag
 * holds no file. Files that cannot be told by their type are named last as files to check.
 */
export function dropCardText(summary: DragSummary, translate: Translate = say): string | null {
  if (!hasFiles(summary)) return null;
  const parts = [
    summary.pictures > 0 ? translate("drop.pictures", { count: summary.pictures }) : null,
    summary.tables > 0 ? translate("drop.tables", { count: summary.tables }) : null,
    summary.notes > 0 ? translate("drop.notes", { count: summary.notes }) : null,
    summary.unknown > 0 ? translate("drop.unknown", { count: summary.unknown }) : null,
  ].filter((part): part is string => part !== null);
  const joined = parts.slice(1).reduce(
    (head, part, at, rest) =>
      translate(at === rest.length - 1 ? "drop.joinLast" : "drop.join", { head, tail: part }),
    parts[0] ?? "",
  );
  return translate("drop.card", { things: joined });
}

/**
 * The wash and the card over the board while files are dragged over it. One of each is made the first
 * time they are shown and kept; they take no pointer, so the drag goes on through them.
 */
export class DropCard {
  readonly #page: Document;
  #wash: HTMLElement | null = null;
  #card: HTMLElement | null = null;
  #shown = false;

  constructor(page: Document) {
    this.#page = page;
  }

  /**
   * Whether the card is on screen.
   */
  get shown(): boolean {
    return this.#shown;
  }

  /**
   * Shows `text` on the card over the board at `area`, or changes the words if it is already shown.
   */
  show(area: DOMRectReadOnly, text: string): void {
    const [wash, card] = this.#parts();
    Object.assign(wash.style, {
      left: `${area.left}px`,
      top: `${area.top}px`,
      width: `${area.width}px`,
      height: `${area.height}px`,
    });
    card.textContent = text;
    // The card is at the middle of the visible board, whatever the board's place on the page.
    card.style.left = `${area.left + area.width / 2}px`;
    card.style.top = `${area.top + area.height / 2}px`;
    if (this.#shown) return;
    this.#shown = true;
    for (const part of [wash, card]) this.#fade(part, true);
  }

  /**
   * Takes the card away: it fades out over `duration-fast`, or goes at once under reduced motion.
   */
  hide(): void {
    if (!this.#shown) return;
    this.#shown = false;
    for (const part of [this.#wash, this.#card]) {
      if (part !== null) this.#fade(part, false);
    }
  }

  /**
   * Takes the card off the page for good.
   */
  destroy(): void {
    this.#shown = false;
    this.#wash?.remove();
    this.#card?.remove();
    this.#wash = null;
    this.#card = null;
  }

  /**
   * The wash and the card, made and put on the page the first time.
   */
  #parts(): readonly [HTMLElement, HTMLElement] {
    if (this.#wash !== null && this.#card !== null) return [this.#wash, this.#card];
    // The wash covers the board and the card sits at its middle; both are fixed to the window, take
    // no pointer and start clear, so the first show fades them in.
    const wash = this.#page.createElement("div");
    wash.dataset["dropWash"] = "";
    wash.setAttribute("aria-hidden", "true");
    Object.assign(wash.style, {
      position: "fixed",
      background: "var(--selection-fill)",
      pointerEvents: "none",
      zIndex: "var(--z-overlay)",
      opacity: "0",
    });
    const card = this.#page.createElement("div");
    card.dataset["dropCard"] = "";
    card.setAttribute("role", "status");
    card.setAttribute("aria-live", "polite");
    card.className = "nui-float text-body-medium text-popover-foreground";
    Object.assign(card.style, {
      position: "fixed",
      transform: "translate(-50%, -50%)",
      padding: "var(--space-3) var(--space-4)",
      borderRadius: "var(--radius-island)",
      pointerEvents: "none",
      zIndex: "var(--z-overlay)",
      opacity: "0",
    });
    this.#page.body.append(wash, card);
    this.#wash = wash;
    this.#card = card;
    return [wash, card];
  }

  /**
   * Fades `part` in or out over `duration-fast`, leaving it at the end opacity.
   */
  #fade(part: HTMLElement, into: boolean): void {
    const end = into ? "1" : "0";
    if (prefersReducedMotion() || typeof part.animate !== "function") {
      part.style.opacity = end;
      return;
    }
    const from = into ? 0 : 1;
    part.style.opacity = end;
    part.animate([{ opacity: from }, { opacity: Number(end) }], {
      duration: DURATION["duration-fast"],
      easing: EASING["ease-standard"],
    });
  }
}
