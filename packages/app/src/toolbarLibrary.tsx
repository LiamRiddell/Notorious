/**
 * @module
 * A toolbar menu shown as a library (#1029, ADR-0241): the shape's type opens in the bar's popup
 * as the rail's shape library does, with the same body (railLibrary.tsx): a search field across
 * every category, then Recent, the category dropdown opened on the category of the choice the
 * selection has (the first, Basic, over a mixed selection), and that category's choices as tiles,
 * so no list holds more than the kit's 64. Recent is the rail slot's the menu names (the Shapes
 * slot's), read from the board store, and a choice made here joins it. A tile runs its choice's
 * row: one command for every selected block, as the list's row did. The search and the category
 * chosen are the popup's own and go when it closes.
 *
 * ```mermaid
 * flowchart LR
 *   CELL["Type cell"] --> POPUP["Library popup: search, Recent, category, tiles"]
 *   STORE["Board store: the slot's Recent"] --> POPUP
 *   POPUP -->|"a tile"| ROW["The choice's row: one command"]
 *   POPUP -->|"a tile"| RECENT["The slot's Recent, newest first"]
 * ```
 */
import type { KeyboardEvent, ReactNode } from "react";
import type { ControlChoice, MenuLibrary, MenuRow } from "./blocks/shared/contract.ts";
import { type ChoiceSource, LIBRARY_LOOK, LibraryBody } from "./railLibrary.tsx";
import { recentWith, useBoardStore } from "./store/boardStore.ts";

/**
 * No choices used yet.
 */
const NONE: readonly string[] = Object.freeze([]);

/**
 * What the library popup is given: the control's name, how it is a library, its choices with
 * their categories and words, and their rows for the selection now.
 */
export interface ToolbarLibraryProps {
  readonly label: string;
  readonly library: MenuLibrary;
  readonly choices: readonly ControlChoice[];
  readonly rows: readonly MenuRow[];
  /**
   * Whether it was opened from the keyboard, which then goes into its search field.
   */
  readonly autoFocus: boolean;
  onChoose(row: MenuRow): void;
  onClose(): void;
}

/**
 * The choices as a library lists them.
 */
export function librarySource(choices: readonly ControlChoice[]): ChoiceSource {
  return { variants: choices };
}

/**
 * The row a tile's choice runs, or undefined for a choice with no row or one that cannot run now.
 */
export function chosenRow(rows: readonly MenuRow[], choice: string): MenuRow | undefined {
  const row = rows.find((each) => each.id === choice);
  return row === undefined || row.disabled !== undefined ? undefined : row;
}

/**
 * The choices of `slot` used last, from the board store's Recent.
 */
export function slotRecent(
  recent: Readonly<Record<string, readonly string[]>>,
  slot: string,
): readonly string[] {
  return Object.hasOwn(recent, slot) ? recent[slot] ?? NONE : NONE;
}

/**
 * Puts `choice` first in the Recent of `slot`, as a pick from the slot's own library does.
 */
export function keepUsed(slot: string, choice: string): void {
  const store = useBoardStore.getState();
  store.keepRecent({ ...store.railRecent, [slot]: recentWith(store.railRecent, slot, choice) });
}

/**
 * The library in the bar's popup. Escape in it closes it and goes no further, so the board keeps
 * its selection.
 */
export function ToolbarLibrary(props: ToolbarLibraryProps): ReactNode {
  const slot = props.library.recent;
  const recent = useBoardStore((state) => slotRecent(state.railRecent, slot));
  const value = props.rows.find((row) => row.checked === true)?.id;
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    // The search field closes it itself, and says so.
    if (!event.defaultPrevented) props.onClose();
  };
  return (
    <div
      role="dialog"
      aria-label={props.label}
      data-toolbar-library=""
      data-elevation="raised"
      className={LIBRARY_LOOK}
      onKeyDown={onKeyDown}
    >
      <LibraryBody
        source={librarySource(props.choices)}
        name={props.label}
        placeholder={props.library.search}
        value={value}
        recent={recent}
        autoFocus={props.autoFocus}
        pick={(choice) => {
          const row = chosenRow(props.rows, choice);
          if (row === undefined) return;
          keepUsed(slot, choice);
          props.onChoose(row);
        }}
        close={props.onClose}
      />
    </div>
  );
}
