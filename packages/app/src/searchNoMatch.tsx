/**
 * @module
 * The no match state of the palette and the Go to panel (design specification §4.12, #1712): the
 * kit EmptyState with the overlay's own words and one action, Clear search, which empties the
 * field and gives it the keyboard back, so the person types again where they were. The empty
 * state cascades in as every kit EmptyState does (`kitEmptyState.ts`).
 */
import type { ReactNode } from "react";
import { Nui } from "@notorious/ui/kit";
import { rowButtons } from "./buttonRow.tsx";

/**
 * What Clear search reads of an overlay: its first field, which takes the keyboard back.
 */
export interface SearchRoot {
  querySelector(selectors: "input"): {
    readonly isConnected: boolean;
    focus(options?: FocusOptions): void;
  } | null;
}

/**
 * Empties a search with `setQuery` and puts the keyboard back in the first field inside `root`,
 * the overlay's own, which the action's button held until it left. A root that is gone (the
 * overlay closed first) only empties the query.
 */
export function clearSearch(root: SearchRoot | null, setQuery: (query: string) => void): void {
  setQuery("");
  const field = root?.querySelector("input") ?? null;
  if (field !== null && field.isConnected) field.focus({ preventScroll: true });
}

/**
 * A search that matched nothing: its `title` and `description`, and the one action labeled
 * `clear`, which calls `onClear`. Any `data-*` the overlay names it by is passed to the kit's root.
 */
export function SearchNoMatch(
  props: {
    readonly title: string;
    readonly description: string;
    readonly clear: string;
    readonly onClear: () => void;
    readonly mark?: string;
  },
): ReactNode {
  return (
    <Nui.EmptyState
      icon="search"
      title={props.title}
      description={props.description}
      data-search-no-match={props.mark ?? ""}
      actions={rowButtons([props.clear], { onAction: props.onClear })}
    />
  );
}
