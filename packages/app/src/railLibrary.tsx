/**
 * @module
 * A rail slot's library (#131): what its flyout's More row opens when the slot has more choices
 * than its flyout lists (the Shapes slot's More shapes). It is a panel beside the slot holding a
 * search field, the ones used last under Recent, a category picker (a plain dropdown of names:
 * Basic, Flowchart, and each library added after, #994, ADR-0241) and the kit's ToolFlyout of
 * the chosen category's choices as tiles, as the reference whiteboard's shape packs are shown one
 * at a time. A search looks across every category and keeps the choices whose name, or one of the
 * words that find them ("diamond", "hex"), holds what is typed. Picking one picks the slot's tool
 * with it, as the flyout does, and closes the library. Escape closes it. The library's body
 * (search, Recent, picker, tiles) is also the shape toolbar's type menu (#1029), over the menu's
 * choices.
 *
 * ```mermaid
 * flowchart LR
 *   ROW["Flyout: More shapes"] --> LIBRARY["Library: search, Recent, picker, one category"]
 *   PICKER["Category picker"] --> LIBRARY
 *   QUERY["What is typed"] --> FILTER["Names and words that hold it, in every category"] --> LIBRARY
 *   LIBRARY -->|"a tile"| PICK["The slot's tool with that choice"]
 * ```
 */
import { type KeyboardEvent, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { Nui, type NuiFlyoutItem, type NuiFlyoutSection } from "@notorious/ui/kit";
import { translate, useTranslate } from "./language.ts";
import type { RailSlot } from "./toolSlots.ts";

/**
 * The id of the flyout's row that opens the library: not an id any choice takes, since a choice's
 * id is a word and this one holds a colon.
 */
export const LIBRARY_ROW = "library:open";

/**
 * What a Recent tile's id starts with, so a choice can show under Recent and under its category
 * (the kit's flyout reads an id once).
 */
export const RECENT_PREFIX = "recent:";

/**
 * The id of the row shown when nothing matches the search.
 */
const NO_MATCH = "library:none";

/**
 * The most characters of a search that are read.
 */
export const MAX_QUERY = 64;

/**
 * The most recent choices shown, two rows of tiles.
 */
export const MAX_RECENT = 6;

/**
 * The most tiles one flyout holds, the kit's own limit: a category, or a search's results.
 */
export const MAX_TILES = 64;

/**
 * A choice a library lists: a rail slot's (ToolVariant) or a toolbar menu's (ControlChoice, the
 * shape's type, #1029), its category naming where it is listed and its words what find it.
 */
export interface LibraryChoice {
  readonly id: string;
  readonly label: string;
  readonly icon?: string;
  readonly category?: string;
  readonly keywords?: readonly string[];
}

/**
 * What a library lists from: a rail slot, or a toolbar menu's choices.
 */
export interface ChoiceSource {
  readonly variants: readonly LibraryChoice[];
}

/**
 * Whether a slot has a library: a choice of it names a category.
 */
export function hasLibrary(slot: RailSlot): boolean {
  return slot.variants.some((variant) => variant.category !== undefined);
}

/**
 * A search as it is compared: lower case, its spaces run together and trimmed, at most
 * MAX_QUERY characters.
 */
export function searchWords(query: string): string {
  return query.slice(0, MAX_QUERY).toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Whether a choice matches a search already read by `searchWords`: its name or one of its words
 * holds it; every choice matches an empty search.
 */
export function matchesSearch(variant: LibraryChoice, words: string): boolean {
  if (words === "") return true;
  const names = [variant.label, ...(variant.keywords ?? [])];
  return names.some((name) => name.toLowerCase().includes(words));
}

/**
 * A choice as a tile, its id prefixed when it is a Recent tile.
 */
function tile(variant: LibraryChoice, prefix = ""): NuiFlyoutItem {
  const id = `${prefix}${variant.id}`;
  return variant.icon === undefined
    ? { id, label: variant.label }
    : { id, icon: variant.icon, label: variant.label };
}

/**
 * The choices a library lists: those that name a category.
 */
function listedOf(source: ChoiceSource): readonly LibraryChoice[] {
  return source.variants.filter((variant) => variant.category !== undefined);
}

/**
 * The source's categories, in the order its choices first name them.
 */
export function libraryCategories(source: ChoiceSource): readonly string[] {
  return [...new Set(listedOf(source).map((variant) => variant.category ?? ""))];
}

/**
 * The category the library opens on: the one holding `value` (the slot's choice, the selected
 * shape's outline), or the first for none, a mixed selection or a value it does not list.
 */
export function openingCategory(source: ChoiceSource, value: string | undefined): string {
  const held = listedOf(source).find((variant) => variant.id === value)?.category;
  return held ?? libraryCategories(source)[0] ?? "";
}

/**
 * The Recent section: the choices used last, at most MAX_RECENT, those no longer offered left
 * out; null when there are none.
 */
export function recentSection(
  source: ChoiceSource,
  recent: readonly string[],
): NuiFlyoutSection | null {
  const listed = listedOf(source);
  const used = recent.slice(0, MAX_RECENT).flatMap((id) => {
    const variant = listed.find((entry) => entry.id === id);
    return variant === undefined ? [] : [tile(variant, RECENT_PREFIX)];
  });
  return used.length === 0 ? null : { kind: "tiles", label: translate("lib.recent"), items: used };
}

/**
 * The library's sections for `query`: with no search, the tiles of `category` alone; with one,
 * the matching tiles of every category, under their names, at most MAX_TILES in all; a dimmed
 * row saying nothing matches when nothing does.
 */
export function librarySections(
  source: ChoiceSource,
  query: string,
  category: string,
): NuiFlyoutSection[] {
  const words = searchWords(query);
  const listed = listedOf(source);
  const sections: NuiFlyoutSection[] = [];
  let room = MAX_TILES;
  for (const each of libraryCategories(source)) {
    if (words === "" && each !== category) continue;
    const items = listed
      .filter((variant) => variant.category === each && matchesSearch(variant, words))
      .slice(0, room)
      .map((variant) => tile(variant));
    room -= items.length;
    if (items.length > 0) sections.push({ kind: "tiles", label: each, items });
  }
  if (sections.length === 0) {
    sections.push({
      kind: "list",
      items: [{
        id: NO_MATCH,
        icon: "search",
        label: translate("lib.noMatch"),
        disabled: true,
      }],
    });
  }
  return sections;
}

/**
 * The choice a library tile picks: a Recent tile's own choice, or undefined for an id that names
 * no choice of the source (the empty row, a word from outside).
 */
export function libraryChoice(source: ChoiceSource, id: string): string | undefined {
  const own = id.startsWith(RECENT_PREFIX) ? id.slice(RECENT_PREFIX.length) : id;
  return source.variants.some((variant) => variant.id === own && variant.category !== undefined)
    ? own
    : undefined;
}

/**
 * Where the library sits beside its slot, in viewport pixels: the rail panel's edges across and
 * the slot's button down.
 */
export interface LibrarySpot {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/**
 * What the library is given.
 */
export interface LibraryProps {
  readonly slot: RailSlot;
  /**
   * The spot beside the slot, or null until its button is laid out.
   */
  readonly spot: LibrarySpot | null;
  readonly value: string | undefined;
  readonly recent: readonly string[];
  readonly pick: (variant: string) => void;
  readonly close: () => void;
}

/**
 * The gap between the rail and the library, and between the library and the window's edges.
 */
const GAP = 8;

/**
 * The library's place: GAP right of the rail, level with the slot, and moved up so it stays GAP
 * inside the window; `height` is the library's own, once drawn.
 */
export function libraryPlace(
  spot: LibrarySpot,
  height: number,
  viewport: { readonly width: number; readonly height: number },
): { readonly left: number; readonly top: number; readonly maxHeight: number } {
  const maxHeight = Math.max(0, viewport.height - 2 * GAP);
  const lowest = viewport.height - GAP - Math.min(height, maxHeight);
  return { left: spot.right + GAP, top: Math.max(GAP, Math.min(spot.top, lowest)), maxHeight };
}

/**
 * The window's size, or none where there is no window (a server render).
 */
function windowSize(): { readonly width: number; readonly height: number } {
  return typeof innerWidth === "number" && typeof innerHeight === "number"
    ? { width: innerWidth, height: innerHeight }
    : { width: 0, height: 0 };
}

/**
 * The library panel: the floating material, raised, and its flyout drawn inside it with no card of its own.
 */
export const LIBRARY_LOOK = "nui-float flex flex-col " +
  "text-card-foreground " +
  "[&_.nui-tool-flyout]:min-h-0 [&_.nui-tool-flyout]:pt-0";

/**
 * The rail's library panel: the library's look, fixed beside the rail over the board.
 */
const PANEL = `fixed z-[var(--z-popover)] ${LIBRARY_LOOK}`;

/**
 * Moves the keyboard from the search field into the tiles on Down; Escape closes the library.
 */
function searchKeys(event: KeyboardEvent<HTMLInputElement>, close: () => void): void {
  if (event.key === "Escape") {
    event.preventDefault();
    close();
    return;
  }
  if (event.key !== "ArrowDown") return;
  const panel = event.currentTarget.closest("[role='dialog']");
  const first = panel?.querySelector<HTMLElement>("[role='menuitemradio']:not([disabled])");
  if (first !== null && first !== undefined) {
    event.preventDefault();
    first.focus();
  }
}

/**
 * The library beside its slot: a dialog holding the library's body, placed beside the rail.
 */
export function LibraryFlyout(props: LibraryProps): ReactNode {
  const { slot, close, spot } = props;
  const panel = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const drawn = panel.current?.offsetHeight ?? 0;
    if (drawn !== height) setHeight(drawn);
  });
  const name = slot.library ?? slot.face("select").label;
  const place = spot === null ? null : libraryPlace(spot, height, windowSize());
  return (
    <div
      ref={panel}
      role="dialog"
      aria-label={name}
      data-rail-library={slot.id}
      data-elevation="raised"
      className={PANEL}
      style={place === null ? { visibility: "hidden" } : place}
    >
      <LibraryBody
        source={slot}
        name={name}
        placeholder={translate("lib.search", { name: name.replace(/^More /, "") })}
        value={props.value}
        recent={props.recent}
        autoFocus
        pick={props.pick}
        close={close}
      />
    </div>
  );
}

/**
 * What a library's body is given: what it lists, its name, the choice it has, the ones used last,
 * and what picking one and closing do.
 */
export interface LibraryBodyProps {
  readonly source: ChoiceSource;
  /**
   * The library's name: its tiles' menu name, and what its search field is named for.
   */
  readonly name: string;
  /**
   * What the empty search field shows ("Search shapes").
   */
  readonly placeholder: string;
  /**
   * The choice it has, checked among the tiles, which names the category it opens on.
   */
  readonly value: string | undefined;
  readonly recent: readonly string[];
  /**
   * Whether the keyboard goes into the search field when it opens.
   */
  readonly autoFocus: boolean;
  readonly pick: (choice: string) => void;
  readonly close: () => void;
}

/**
 * A library's body, the rail's (#131) and the shape type menu's (#1029): the search field, then
 * Recent and the category picker while nothing is searched, then the kit's ToolFlyout of tiles
 * drawn in place, so the menu holds only its items. The search and the category chosen are its
 * own, gone when it closes.
 */
export function LibraryBody(props: LibraryBodyProps): ReactNode {
  const { source, close } = props;
  const translate = useTranslate();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState(() => openingCategory(source, props.value));
  return (
    <>
      <div className="p-[var(--space-2)] pb-[var(--space-1)]">
        <Nui.Input
          type="search"
          size="sm"
          icon="search"
          placeholder={props.placeholder}
          aria-label={translate("lib.search", { name: props.name })}
          value={query}
          maxLength={MAX_QUERY}
          autoFocus={props.autoFocus}
          onChange={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={(event) => searchKeys(event, close)}
        />
      </div>
      {searchWords(query) === ""
        ? <Browsing {...props} category={category} choose={setCategory} />
        : null}
      <Tiles {...props} sections={librarySections(source, query, category)} />
    </>
  );
}

/**
 * A flyout of library tiles: picking one picks its choice.
 */
function Tiles(
  props: LibraryBodyProps & { readonly sections: NuiFlyoutSection[] },
): ReactNode {
  const { source } = props;
  return (
    <Nui.ToolFlyout
      sections={props.sections}
      {...(props.value === undefined ? {} : { value: props.value })}
      label={props.name}
      autoFocus={false}
      onSelect={(id) => {
        const choice = libraryChoice(source, id);
        if (choice !== undefined) props.pick(choice);
      }}
      onClose={props.close}
    />
  );
}

/**
 * What the library shows over the tiles when nothing is searched: Recent, then the category
 * picker, a plain dropdown of the categories' names, when there is more than one.
 */
function Browsing(
  props: LibraryBodyProps & {
    readonly category: string;
    readonly choose: (category: string) => void;
  },
): ReactNode {
  const [open, setOpen] = useState(false);
  const recent = recentSection(props.source, props.recent);
  const categories = libraryCategories(props.source);
  return (
    <>
      {recent === null ? null : <Tiles {...props} sections={[recent]} />}
      {categories.length < 2 ? null : (
        // One layer above the tiles' flyout, which the kit puts on z-popover, so the open list
        // shows over it.
        <div
          className="relative z-[calc(var(--z-popover)+1)] px-[var(--space-2)] pb-[var(--space-1)]"
          data-library-categories=""
        >
          <Nui.Select
            size="sm"
            label={translate("lib.category")}
            value={props.category}
            options={[...categories]}
            open={open}
            onClick={() => setOpen(!open)}
            onValueChange={(chosen) => {
              setOpen(false);
              if (categories.includes(chosen)) props.choose(chosen);
            }}
          />
        </div>
      )}
    </>
  );
}
