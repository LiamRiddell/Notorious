/**
 * @module
 * The History panel's lane graph drawing only the points on screen (#1446, ADR-0032). The graph
 * is the kit's `HistoryGraph`, a listbox the kit lays out and moves through with the keys; it is
 * given only the points in view and a few past each edge, inside a box padded to where they
 * sit, so the panel body scrolls as tall as every point would be. Its rows are measured as they
 * are drawn and named with their place in the whole history (`aria-posinset` of
 * `aria-setsize`). Up and Down are the kit's, which bring the next point into view and so into
 * the drawn points; Home and End first scroll to the first or last point, then hand the key to
 * the graph once that point is drawn, so the kit moves to the true first or last.
 *
 * ```mermaid
 * flowchart LR
 *   POINTS["historyPoints, newest first"] --> WINDOW["useRowWindow: the points in view"]
 *   WINDOW --> GRAPH["Nui.HistoryGraph of those points, padded to their place"]
 *   GRAPH -->|"rows measured"| WINDOW
 *   HOME["Home or End"] -->|"scroll to the end"| WINDOW
 *   WINDOW -->|"the end drawn"| AGAIN["the key handed to the graph"]
 * ```
 */
import { type KeyboardEvent, type ReactNode, useLayoutEffect, useMemo, useRef } from "react";
import { Nui } from "@notorious/ui/kit";
import type { GraphPoint } from "./historyView.ts";
import {
  type RowWindow,
  useRowMotionEnd,
  useRowMotionStart,
  useRowWindow,
} from "@notorious/app/plugin";

/**
 * A point's height before it was measured: the kit's 32 for a label and 64 for every other
 * point the app draws (a change, a branch or a merge).
 */
export function pointHeight(point: GraphPoint): number {
  return point.kind === "label" ? 32 : 64;
}

/**
 * A point's key: its id.
 */
function pointKey(point: GraphPoint): string {
  return point.id;
}

/**
 * For each point, its place among the points a person can choose (every one but a label), from
 * 1, or 0 for a label; and how many can be chosen.
 */
export function optionPlaces(
  points: readonly GraphPoint[],
): { readonly places: readonly number[]; readonly total: number } {
  let total = 0;
  const places = points.map((point) => point.kind === "label" ? 0 : ++total);
  return { places, total };
}

/**
 * The lane graph of `points`, drawing those in view.
 */
export function HistoryWindow(
  props: {
    readonly points: readonly GraphPoint[];
    readonly label: string;
    readonly onSelect: (id: string) => void;
  },
): ReactNode {
  const { points } = props;
  // Read before the window keeps the reader's place, so that scroll is not taken for a move.
  const motion = useRowMotionStart(points);
  const rowWindow = useRowWindow({
    rows: points,
    keyOf: pointKey,
    estimate: pointHeight,
    follow: false,
    own: false,
    kept: null,
    keepPlace: true,
  });
  const { first, end } = rowWindow.span;
  const shown = points.slice(first, end);
  const pending = useRef<string | null>(null);
  useGraphRows(rowWindow, shown, points);
  // A new step fades in and the steps that stay glide, once the graph's rows carry their keys.
  const { indexOf } = rowWindow;
  const has = useMemo(() => (key: string) => indexOf(key) !== undefined, [indexOf]);
  useRowMotionEnd(motion, rowWindow.list, has, "data-row-key");
  useLayoutEffect(() => {
    // A Home or End waiting for its end to be drawn is handed to the graph now that it is.
    const key = pending.current;
    const drawn = key === "Home" ? first === 0 : end >= points.length;
    if (key === null || !drawn) return;
    pending.current = null;
    rowWindow.list.current?.querySelector("[role='listbox']")?.dispatchEvent(
      new globalThis.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
  });
  // Read before the graph's own keys, so a Home or End it cannot reach yet stops there.
  const onKeyDownCapture = (event: KeyboardEvent<HTMLElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== "Home" && event.key !== "End") return;
    const drawn = event.key === "Home" ? first === 0 : end >= points.length;
    if (drawn) return;
    // The kit moves only among the points it was given: bring the end in first.
    event.preventDefault();
    pending.current = event.key;
    rowWindow.jump(event.key === "End");
  };
  return (
    <div
      ref={rowWindow.list}
      data-history-window=""
      data-points={points.length}
      data-drawn={shown.length}
      onKeyDownCapture={onKeyDownCapture}
      style={{
        overflowAnchor: "none",
        paddingTop: rowWindow.places.top(first),
        paddingBottom: rowWindow.places.height - rowWindow.places.top(end),
      }}
    >
      <Nui.HistoryGraph
        points={[...shown]}
        label={props.label}
        onSelect={props.onSelect}
      />
    </div>
  );
}

/**
 * After each draw: every row of the graph is measured under its point's key, and each point a
 * person can choose is named with its place in the whole history.
 */
function useGraphRows(
  rowWindow: RowWindow,
  shown: readonly GraphPoint[],
  points: readonly GraphPoint[],
): void {
  const { places, total } = optionPlaces(points);
  const first = rowWindow.span.first;
  useLayoutEffect(() => {
    const box = rowWindow.list.current?.querySelector(".nui-history-graph__rows");
    if (box === null || box === undefined) return undefined;
    const stops: (() => void)[] = [];
    [...box.children].forEach((row, at) => {
      const point = shown[at];
      if (point === undefined || !(row instanceof HTMLElement)) return;
      row.setAttribute("data-row-key", point.id);
      const place = places[first + at] ?? 0;
      // The kit reuses a row's element for whichever point is drawn there, so a label (which is
      // no option and may have no place) loses what an option there had.
      if (place > 0) {
        row.setAttribute("aria-setsize", String(total));
        row.setAttribute("aria-posinset", String(place));
      } else {
        row.removeAttribute("aria-setsize");
        row.removeAttribute("aria-posinset");
      }
      const stop = rowWindow.measure(row);
      if (stop !== undefined) stops.push(stop);
    });
    return () => stops.forEach((stop) => stop());
  });
}
