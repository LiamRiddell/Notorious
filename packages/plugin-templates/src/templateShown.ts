/**
 * @module
 * Which of the templates plugin's dialogs are open over the board, and the board they act on: the
 * Save as template dialog on the blocks it opened on, and the Templates list (#228). The board
 * store held this before the plugin was its own package (ADR-0380); the open board's part sets it
 * and the dialogs read it.
 *
 * ```mermaid
 * flowchart LR
 *   PART["TemplatesBoardPart: save, openList"] -->|"update"| SHOWN["SHOWN_TEMPLATES"]
 *   SHOWN -->|"useShownTemplates"| DIALOGS["Save as template, Templates"]
 *   CLOSE["The board closes"] -->|"clear"| SHOWN
 * ```
 */
import { useSyncExternalStore } from "react";
import type { BoardPartHost } from "@notorious/app/plugin";

/**
 * The blocks the Save as template dialog saves (#228), and the name it starts with.
 */
export interface TemplateSave {
  readonly blocks: readonly string[];
  readonly name: string;
}

/**
 * The dialogs open over one board: the board's part that opened them, the board's host they act
 * through, the save dialog's blocks or null while it is closed, and whether the list is open.
 */
export interface ShownTemplates {
  readonly owner: object;
  readonly host: BoardPartHost;
  readonly save: TemplateSave | null;
  readonly list: boolean;
}

/**
 * The open board's dialogs, which the dialogs subscribe to. Only the part that opened them may
 * change or clear them, so a board closing never closes another board's.
 */
export class ShownTemplatesStore {
  #owner: object | null = null;
  #shown: ShownTemplates | null = null;
  readonly #listeners = new Set<() => void>();

  /**
   * The dialogs open now, or null when none is.
   */
  get shown(): ShownTemplates | null {
    return this.#shown;
  }

  /**
   * Sets what `owner`'s board shows, the fields not given kept when `owner` showed them already.
   */
  update(
    owner: object,
    host: BoardPartHost,
    change: { readonly save?: TemplateSave | null; readonly list?: boolean },
  ): void {
    const kept = this.#owner === owner ? this.#shown : null;
    const save = change.save === undefined ? kept?.save ?? null : change.save;
    const list = change.list ?? kept?.list ?? false;
    this.#owner = owner;
    this.#shown = save === null && !list ? null : { owner, host, save, list };
    this.#tell();
  }

  /**
   * Closes every dialog `owner`'s board opened; another board's stay.
   */
  clear(owner: object): void {
    if (this.#owner !== owner) return;
    this.#owner = null;
    this.#shown = null;
    this.#tell();
  }

  /**
   * Hears each change; answers the way to stop.
   */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  #tell(): void {
    for (const listener of [...this.#listeners]) listener();
  }
}

/**
 * The page's one store of the templates plugin's open dialogs.
 */
export const SHOWN_TEMPLATES: ShownTemplatesStore = new ShownTemplatesStore();

/**
 * The dialogs open now, drawn again whenever they change.
 */
export function useShownTemplates(
  store: ShownTemplatesStore = SHOWN_TEMPLATES,
): ShownTemplates | null {
  return useSyncExternalStore(
    (listener) => store.subscribe(listener),
    () => store.shown,
    () => store.shown,
  );
}
