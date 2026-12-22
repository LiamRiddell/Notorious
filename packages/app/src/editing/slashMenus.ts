/**
 * @module
 * The slash menu on screen (#489, ADR-0262): the one menu of the open edit, for
 * `useSyncExternalStore`. The field's extension (slashMenu.ts) shows it, moves it as more is
 * typed and closes it; the layer (slashMenuLayer.tsx) draws it under the slash. A click on a kind
 * or a press away comes back through here to the field, which owns the text.
 */
import { isConvertibleKind } from "@notorious/model/blocks";
import type { SlashMenuView } from "../blocks/shared/editingContract.ts";
import { isSlashFormat } from "./slashFormats.ts";

/**
 * The menu of a board's edits.
 */
export class SlashMenus {
  readonly #listeners = new Set<() => void>();
  #shown: SlashMenuView | null = null;

  current = (): SlashMenuView | null => this.#shown;

  subscribe = (listener: () => void): () => void => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  #set(shown: SlashMenuView | null): void {
    if (this.#shown === shown) return;
    this.#shown = shown;
    for (const listener of [...this.#listeners]) listener();
  }

  /**
   * Draws the menu a field opened or changed.
   */
  show(menu: SlashMenuView): void {
    this.#set(menu);
  }

  /**
   * Takes the menu away: the field closed it, or the edit ended.
   */
  hide(): void {
    this.#set(null);
  }

  /**
   * A click on a row: the field turns the block into the kind, or writes the format on the line.
   * A value that is neither one of the kinds nor one of the formats does nothing.
   */
  choose(kind: unknown): void {
    const shown = this.#shown;
    if (shown === null) return;
    if (isConvertibleKind(kind) || isSlashFormat(kind)) shown.choose(kind);
  }

  /**
   * A press away or the window losing focus: the field closes the menu, the slash stays.
   */
  dismiss(): void {
    this.#shown?.dismiss();
  }
}
