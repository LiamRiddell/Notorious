/// <reference lib="dom" />
/**
 * @module
 * A board card or row on Home dragged onto a project row in the navigation panel (#3441, design
 * specification 4.22, row "A board card or row on Home"). A press on a card moved past
 * DRAG_THRESHOLD pixels carries a ghost chip with the board's name; a project row the board can go
 * to lights (`selection-soft` with a `stroke-hairline` `selection` edge) only while the pointer is
 * over it; let go there, it runs the same move the row menu's Move to project entry runs, so
 * `vault.entry.move` is the one command. Let go on the project the board is already in, over
 * anything else, or Escape, and nothing happens: the ghost flies back to the card. A project that
 * went away mid-drag is said in a notice, and the core's own refusal goes the way it does for the
 * menu.
 *
 * ```mermaid
 * flowchart LR
 *   PRESS["Press on a board card or row"] -->|"moves 6 px"| GHOST["A ghost chip with the name"]
 *   GHOST -->|"over a project the board can go to"| LIT["The row lights"]
 *   LIT -->|"let go"| MOVE["move(board, project): vault.entry.move"]
 *   GHOST -->|"Escape, own project, anywhere else"| BACK["The ghost flies back, nothing runs"]
 * ```
 */
import { prefersReducedMotion } from "./foldMotion.ts";
import { ENTRY_ATTRIBUTE } from "./entryContextMenu.ts";
import { foreignEvent } from "./keyboard/eventOrigin.ts";
import { GHOST_APPEAR, GHOST_DROP, GHOST_OPACITY, ghostFlight } from "./railGhost.ts";
import type { TreeEntry } from "./types.ts";

/**
 * The attribute a project row in the navigation panel carries: the project's id.
 */
export const DROP_PROJECT_ATTRIBUTE = "data-drop-project";

/**
 * The attribute a project row carries while a board dragged over it can go there.
 */
export const DROP_OVER_ATTRIBUTE = "data-drop-over";

/**
 * How far a press must travel, in pixels, before it drags a board instead of clicking.
 */
export const ENTRY_DRAG_THRESHOLD = 6;

/**
 * The most characters of a board's name the ghost shows.
 */
export const GHOST_NAME_LIMIT = 40;

/**
 * Whether a drop of a board on a project goes ahead, and when it does not, why.
 */
export type DropVerdict =
  | { readonly ok: true; readonly board: TreeEntry; readonly project: string }
  | { readonly ok: false; readonly why: "board-gone" | "project-gone" | "same-project" };

/**
 * Whether the board `dragged` may go into `project` in `entries`: both must exist now, `dragged`
 * must be a board and `project` a project, and the board must not be in the project already.
 */
export function dropVerdict(
  entries: readonly TreeEntry[],
  dragged: string,
  project: string,
): DropVerdict {
  const board = entries.find((entry) => entry.id === dragged && entry.kind === "board");
  if (board === undefined) return { ok: false, why: "board-gone" };
  const target = entries.find((entry) => entry.id === project && entry.kind === "project");
  if (target === undefined) return { ok: false, why: "project-gone" };
  return board.parent === project
    ? { ok: false, why: "same-project" }
    : { ok: true, board, project };
}

/**
 * A board's name as the ghost shows it: control characters and line breaks become spaces, runs of
 * space collapse, and it is cut to GHOST_NAME_LIMIT characters (never in the middle of a pair).
 */
export function ghostName(name: string): string {
  const flat = [...name].map((letter) => isControl(letter) ? " " : letter).join("")
    .replace(/\s+/g, " ").trim();
  const letters = [...flat];
  return letters.length <= GHOST_NAME_LIMIT
    ? flat
    : `${letters.slice(0, GHOST_NAME_LIMIT - 1).join("")}\u2026`;
}

/**
 * Whether a character is a control character or a line or paragraph separator.
 */
function isControl(letter: string): boolean {
  const code = letter.codePointAt(0) ?? 0;
  return code < 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029;
}

/**
 * The id of the board a press at `target` is on: the nearest card or row marked with its entry,
 * when it is a board in `entries`; null for a project row, a missing entry or anything else.
 */
export function boardAt(target: EventTarget | null, entries: readonly TreeEntry[]): string | null {
  if (typeof Element === "undefined" || !(target instanceof Element)) return null;
  const id = target.closest(`[${ENTRY_ATTRIBUTE}]`)?.getAttribute(ENTRY_ATTRIBUTE) ?? "";
  return entries.some((entry) => entry.id === id && entry.kind === "board") ? id : null;
}

/**
 * What the drag reaches on the page and in the app.
 */
export interface EntryDragHost {
  /**
   * The tree as it is now, read again on every move and at the drop, so a project deleted mid-drag
   * is seen.
   */
  entries(): readonly TreeEntry[];
  /**
   * Moves the board into the project: the call the Move to project menu entry makes.
   */
  move(board: TreeEntry, project: string): void;
  /**
   * Says why a drop was refused.
   */
  refuse(why: "board-gone" | "project-gone"): void;
}

/**
 * The project row under a page point, as its id and element, or null.
 */
function projectUnder(
  page: Document,
  at: { readonly x: number; readonly y: number },
): { readonly id: string; readonly row: Element } | null {
  if (!Number.isFinite(at.x) || !Number.isFinite(at.y)) return null;
  const row = page.elementFromPoint(at.x, at.y)?.closest(`[${DROP_PROJECT_ATTRIBUTE}]`);
  const id = row?.getAttribute(DROP_PROJECT_ATTRIBUTE) ?? "";
  return row === null || row === undefined || id === "" ? null : { id, row };
}

/**
 * One drag of a board from Home to a project row, from the press to the drop: the ghost, the row it
 * lights and the listeners it holds on the window. `cancel` ends it with nothing moved.
 */
export class EntryDrag {
  readonly #board: string;
  readonly #name: string;
  readonly #host: EntryDragHost;
  readonly #from: { x: number; y: number };
  readonly #page: Document;
  readonly #stop = new AbortController();
  #ghost: HTMLElement | null = null;
  #lit: Element | null = null;
  #last: { x: number; y: number };
  #ended = false;
  #started = false;
  #saved: { readonly select: string; readonly cursor: string } | null = null;

  constructor(
    board: TreeEntry,
    from: { readonly x: number; readonly y: number },
    host: EntryDragHost,
    page: Document,
  ) {
    this.#board = board.id;
    this.#name = ghostName(board.name);
    this.#from = { ...from };
    this.#last = { ...from };
    this.#host = host;
    this.#page = page;
    const signal = this.#stop.signal;
    const view = page.defaultView;
    view?.addEventListener("pointermove", (event) => this.move(event), { signal });
    view?.addEventListener("pointerup", (event) => this.drop(event), { signal });
    view?.addEventListener("pointercancel", () => this.cancel(), { signal });
    view?.addEventListener("blur", () => this.cancel(), { signal });
    view?.addEventListener("keydown", (event) => {
      if (foreignEvent(event) || event.key !== "Escape" || this.#ghost === null) return;
      // Escape ends the drag here, before any other key handler reads it.
      event.preventDefault();
      event.stopPropagation();
      this.cancel();
    }, { signal, capture: true });
  }

  /**
   * Whether the press has become a drag.
   */
  get dragging(): boolean {
    return this.#ghost !== null;
  }

  /**
   * Whether the press ever became a drag, even if Escape, a cancel or a blur has since ended it.
   * The click that follows the release is swallowed on this, so a canceled drag never opens the
   * board it started on.
   */
  get started(): boolean {
    return this.#started;
  }

  /**
   * Follows the pointer: past the threshold the ghost appears, and the project row under the
   * pointer lights when the board can go there.
   */
  move(event: { readonly clientX: number; readonly clientY: number }): void {
    if (this.#ended) return;
    const at = { x: event.clientX, y: event.clientY };
    const far = Math.hypot(at.x - this.#from.x, at.y - this.#from.y) >= ENTRY_DRAG_THRESHOLD;
    if (this.#ghost === null && !far) return;
    const ghost = this.#ghost ?? this.#makeGhost();
    this.#last = at;
    ghost.style.left = `${at.x}px`;
    ghost.style.top = `${at.y}px`;
    const over = projectUnder(this.#page, at);
    const allowed = over !== null && dropVerdict(this.#host.entries(), this.#board, over.id).ok;
    this.#light(allowed ? over.row : null);
    this.#page.documentElement.style.cursor = "grabbing";
  }

  /**
   * Lets go: over a project the board can go to it moves there; anywhere else nothing runs.
   * Answers whether the press was a drag, so the click that follows is swallowed.
   */
  drop(event: { readonly clientX: number; readonly clientY: number }): boolean {
    if (this.#ended) return false;
    const dragged = this.#ghost !== null;
    const point = { x: event.clientX, y: event.clientY };
    const over = dragged ? projectUnder(this.#page, point) : null;
    const verdict = over === null ? null : dropVerdict(this.#host.entries(), this.#board, over.id);
    this.#end(verdict?.ok === true ? "drop" : "cancel", point);
    if (verdict === null || !dragged) return dragged;
    if (verdict.ok) this.#host.move(verdict.board, verdict.project);
    else if (verdict.why !== "same-project") this.#host.refuse(verdict.why);
    return true;
  }

  /**
   * Ends the drag with nothing moved.
   */
  cancel(): void {
    this.#end("cancel", this.#last);
  }

  /**
   * Lights `row`, and puts out the one lit before it.
   */
  #light(row: Element | null): void {
    if (row === this.#lit) return;
    this.#lit?.removeAttribute(DROP_OVER_ATTRIBUTE);
    row?.setAttribute(DROP_OVER_ATTRIBUTE, "true");
    this.#lit = row;
  }

  /**
   * Ends the drag: the listeners and the light go at once, and the ghost leaves by its own motion,
   * fading where it was let go or flying back to the press, or at once under reduced motion.
   */
  #end(how: "drop" | "cancel", at: { readonly x: number; readonly y: number }): void {
    if (this.#ended) return;
    this.#ended = true;
    this.#stop.abort();
    this.#light(null);
    this.#restorePage();
    const ghost = this.#ghost;
    this.#ghost = null;
    if (ghost === null) return;
    const remove = () => ghost.remove();
    if (prefersReducedMotion() || typeof ghost.animate !== "function") return remove();
    const motion = how === "drop"
      ? GHOST_DROP
      : ghostFlight({ x: this.#from.x - at.x, y: this.#from.y - at.y });
    ghost.animate(motion.keyframes, { ...motion.options, fill: "forwards" }).finished.then(
      remove,
      remove,
    );
  }

  /**
   * Gives the page back the text selection and cursor it had before the drag took them.
   */
  #restorePage(): void {
    const saved = this.#saved;
    if (saved === null) return;
    this.#saved = null;
    const style = this.#page.documentElement.style;
    for (
      const [name, value] of [["user-select", saved.select], ["cursor", saved.cursor]] as const
    ) {
      if (value === "") style.removeProperty(name);
      else style.setProperty(name, value);
    }
  }

  #makeGhost(): HTMLElement {
    const style = this.#page.documentElement.style;
    this.#saved = { select: style.userSelect, cursor: style.cursor };
    style.userSelect = "none";
    this.#started = true;
    const ghost = this.#page.createElement("div");
    ghost.setAttribute("aria-hidden", "true");
    ghost.dataset["entryGhost"] = "";
    // The name goes in as text, never markup.
    ghost.textContent = this.#name;
    Object.assign(ghost.style, {
      position: "fixed",
      left: "0",
      top: "0",
      translate: "var(--space-2) var(--space-2)",
      maxWidth: "var(--menu-width)",
      padding: "var(--space-1) var(--space-3)",
      borderRadius: "var(--radius-md)",
      background: "var(--selection-fill-strong)",
      border: "var(--stroke-hairline) solid var(--selection)",
      color: "var(--foreground)",
      font: "var(--text-caption) var(--font-sans)",
      whiteSpace: "nowrap",
      overflow: "hidden",
      textOverflow: "ellipsis",
      opacity: String(GHOST_OPACITY),
      pointerEvents: "none",
      zIndex: "var(--z-overlay)",
    });
    this.#page.body.appendChild(ghost);
    // It appears over duration-fast, unless the reader asks for no motion.
    if (!prefersReducedMotion() && typeof ghost.animate === "function") {
      ghost.animate(GHOST_APPEAR.keyframes, GHOST_APPEAR.options);
    }
    this.#ghost = ghost;
    return ghost;
  }
}

/**
 * Starts a drag for a primary mouse or pen press on a board card or row, and swallows the click
 * that follows a drag. Answers the drag, or null when the press is not on a board, not primary, or
 * a touch (a touch scrolls; the Move to project menu entry is the way there).
 */
export function pressOnBoard(
  event: {
    readonly target: EventTarget | null;
    readonly button: number;
    readonly pointerType: string;
    readonly clientX: number;
    readonly clientY: number;
  },
  host: EntryDragHost,
  page: Document,
): EntryDrag | null {
  if (event.button !== 0 || (event.pointerType !== "mouse" && event.pointerType !== "pen")) {
    return null;
  }
  const entries = host.entries();
  const id = boardAt(event.target, entries);
  const board = entries.find((entry) => entry.id === id);
  if (board === undefined) return null;
  const drag = new EntryDrag(board, { x: event.clientX, y: event.clientY }, host, page);
  armClickSwallow(drag, page);
  return drag;
}

/**
 * Swallows, once, the click that follows the release of a press that became a drag, even a drag
 * Escape, a pointer cancel or a blur ended. A press that never reaches its release (a cancel or a
 * blur) takes its waiting listener away, and the timer goes with the click or at the next turn.
 */
function armClickSwallow(drag: EntryDrag, page: Document): void {
  const view = page.defaultView;
  if (view === null) return;
  const waiting = new AbortController();
  const options = { once: true, capture: true, signal: waiting.signal };
  view.addEventListener("pointercancel", () => waiting.abort(), options);
  view.addEventListener("blur", () => waiting.abort(), options);
  view.addEventListener("pointerup", () => {
    waiting.abort();
    if (!drag.started) return;
    let timer = 0;
    const swallow = (click: Event) => {
      view.clearTimeout(timer);
      click.stopPropagation();
      click.preventDefault();
    };
    view.addEventListener("click", swallow, { capture: true, once: true });
    // A click that never comes does not leave the swallow waiting for a later, real one.
    timer = view.setTimeout(
      () => view.removeEventListener("click", swallow, { capture: true }),
      0,
    );
  }, { once: true, capture: true, signal: waiting.signal });
}
