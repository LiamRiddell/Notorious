/**
 * @module
 * Where a row dragged in the Layers panel lands (#140, ADR-0134): the panel lists the layers from
 * the top down, and `board.layer.arrange` counts places from the bottom, so a drop above or below
 * a row is turned into the place the layer takes once it is lifted out of the list.
 */

import type { Layer } from "@notorious/protocol";
import type { PageCall } from "@notorious/app/plugin";

/**
 * The place from the bottom (0) a layer dragged from row `from` lands at, dropped `position`
 * row `at`, rows counted from the top among `count`.
 */
export function droppedPlace(
  from: number,
  at: number,
  position: "before" | "after",
  count: number,
): number {
  // Its row among the others once it is lifted out, from the top.
  const below = position === "after" ? at + 1 : at;
  const row = from < below ? below - 1 : below;
  return Math.max(0, Math.min(count - 1, count - 1 - row));
}

/**
 * The `board.layer.arrange` call a drop runs: the layer of row `dragged` (an id) dropped on the
 * `position` side of the row `target` (an id), `rows` listed from the top down. Null when either
 * row is no longer listed (another writer removed it mid-drag) or the drop would leave the layer
 * where it is, as a drop on its own row or the line beside it does.
 */
export function dropCall(
  rows: readonly Layer[],
  dragged: string,
  target: string,
  position: "before" | "after",
): PageCall | null {
  const from = rows.findIndex((row) => row.id === dragged);
  const at = rows.findIndex((row) => row.id === target);
  const layer = rows[from];
  if (layer === undefined || at < 0) return null;
  const place = droppedPlace(from, at, position, rows.length);
  // Rows are listed from the top, the place counts from the bottom.
  if (place === rows.length - 1 - from) return null;
  return { command: "board.layer.arrange", input: { name: layer.name, place } };
}

/**
 * The `board.layer.arrange` call Alt with Up (`-1`) or Down (`1`) runs on row `id`: one place up
 * or down the list. Null for a row not listed or at either end.
 */
export function stepCall(rows: readonly Layer[], id: string, direction: 1 | -1): PageCall | null {
  const at = rows.findIndex((row) => row.id === id);
  const layer = rows[at];
  if (layer === undefined || rows[at + direction] === undefined) return null;
  return {
    command: "board.layer.arrange",
    input: { name: layer.name, to: direction === -1 ? "forward" : "backward" },
  };
}

/**
 * The insertion line a drag shows: where `drop` points, only while a drop there would change the
 * order. Computed once per render for the one row under the pointer, never per row, so a drag over
 * 1,000 rows costs one `dropCall`, not a thousand.
 */
export function shownLine(
  rows: readonly Layer[],
  dragged: string | null,
  drop: { readonly id: string; readonly position: "before" | "after" } | null,
): { readonly id: string; readonly position: "before" | "after" } | null {
  if (dragged === null || drop === null) return null;
  return dropCall(rows, dragged, drop.id, drop.position) === null ? null : drop;
}
