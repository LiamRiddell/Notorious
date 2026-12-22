/**
 * @module
 * A region whose rows are still being read (design specification §4.11.4, #1716): it paints its
 * frame at once and, while it waits, row skeletons at the list's own row height, as many as fit
 * its box and never more (the kit `Skeleton`, `rows`). It is `aria-busy` until its content lands,
 * then says once, politely, "{region} loaded, N items", never once per row. A skeleton is not drawn
 * for a wait shorter than `duration-fast`, and once drawn stays at least `duration-swap`, so it
 * never flickers. The content then cross-fades in over the skeleton in the same box, over
 * `duration-swap` on `ease-standard`, and in one frame under reduced motion. The rows are hidden
 * from assistive technology.
 *
 * ```mermaid
 * flowchart LR
 *   WAIT["Busy"] -->|"after duration-fast"| SKELETON["Row skeletons, aria-busy"]
 *   WAIT -->|"content within duration-fast"| CONTENT
 *   SKELETON -->|"content, at least duration-swap later"| SWAP["Cross fade over duration-swap"]
 *   SWAP --> CONTENT["The rows"]
 *   CONTENT --> SAY["One polite announcement"]
 * ```
 */
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Skeleton } from "@notorious/ui/react";
import { DURATION } from "@notorious/ui/motion";
import { useTranslate } from "./language.ts";

/**
 * What a region shows now: nothing (a wait too short to draw), its skeleton, or its content.
 */
export type RegionShown = "nothing" | "skeleton" | "content";

/**
 * What the region draws: while `busy`, nothing until it has `waited` `duration-fast`, then its
 * skeleton; once the content is in, the skeleton still while it has been drawn (`skeletonFor`
 * milliseconds, null when it never was) for less than `duration-swap`, then the content.
 */
export function regionShown(
  busy: boolean,
  waited: number,
  skeletonFor: number | null,
): RegionShown {
  if (busy) return waited >= DURATION["duration-fast"] ? "skeleton" : "nothing";
  if (skeletonFor !== null && skeletonFor < DURATION["duration-swap"]) return "skeleton";
  return "content";
}

/**
 * The most rows a region draws, however tall it is.
 */
export const MOST_SKELETON_ROWS = 400;

/**
 * How many rows of `rowHeight` fit a box `height` high: at least one, never more than fit nor
 * than `MOST_SKELETON_ROWS`, and none for a box or a row that cannot be measured.
 */
export function rowsThatFit(height: number, rowHeight: number): number {
  if (!Number.isFinite(height) || !Number.isFinite(rowHeight) || rowHeight <= 0 || height <= 0) {
    return 0;
  }
  return Math.max(1, Math.min(MOST_SKELETON_ROWS, Math.floor(height / rowHeight)));
}

/**
 * The region's state over time: what it shows, read again when a wait runs out, and whether a
 * skeleton was drawn before the content, so the content fades in over it.
 */
function useRegionShown(busy: boolean): { readonly shown: RegionShown; readonly swapped: boolean } {
  const [, tick] = useState(0);
  const since = useRef<{ busy: number | null; skeleton: number | null; drawn: boolean }>({
    busy: null,
    skeleton: null,
    drawn: false,
  });
  const now = performance.now();
  const mark = since.current;
  if (busy && mark.busy === null) {
    mark.busy = now;
    mark.drawn = false;
  }
  if (!busy) mark.busy = null;
  const waited = mark.busy === null ? 0 : now - mark.busy;
  const shown = regionShown(busy, waited, mark.skeleton === null ? null : now - mark.skeleton);
  if (shown === "skeleton" && mark.skeleton === null) {
    mark.skeleton = now;
    mark.drawn = true;
  }
  if (shown === "content") mark.skeleton = null;
  useEffect(() => {
    // Wake once the wait or the skeleton's least time is over.
    const wait = shown === "nothing"
      ? DURATION["duration-fast"]
      : shown === "skeleton" && !busy
      ? DURATION["duration-swap"]
      : null;
    if (wait === null) return;
    const timer = setTimeout(() => tick((count) => count + 1), wait);
    return () => clearTimeout(timer);
  }, [shown, busy]);
  return { shown, swapped: shown === "content" && mark.drawn };
}

/**
 * The skeleton's box, measured, so it draws as many rows as fit it.
 */
function useBox(): {
  readonly ref: (element: HTMLDivElement | null) => void;
  readonly width: number;
  readonly height: number;
} {
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    if (element === null || typeof ResizeObserver === "undefined") return;
    const read = () => {
      const rect = element.getBoundingClientRect();
      setBox((known) =>
        known.width === rect.width && known.height === rect.height
          ? known
          : { width: rect.width, height: rect.height }
      );
    };
    read();
    const watcher = new ResizeObserver(read);
    watcher.observe(element);
    return () => watcher.disconnect();
  }, [element]);
  return { ref: setElement, ...box };
}

/**
 * The fade both layers share: opacity over `duration-swap` on `ease-standard`, none under reduced
 * motion. Both sit in the one grid cell, so the content lands in the skeleton's box.
 */
const LAYER = "[grid-area:1/1] flex min-h-0 min-w-0 flex-col transition-opacity " +
  "duration-[var(--duration-swap)] ease-[var(--ease-standard)] motion-reduce:transition-none";

/**
 * True for `duration-swap` after `swapped` turns true: the skeleton fading out under the content.
 */
function useFading(swapped: boolean): boolean {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!swapped) {
      setSettled(false);
      return;
    }
    // The skeleton stays under the content for the fade, then leaves.
    const timer = setTimeout(() => setSettled(true), DURATION["duration-swap"]);
    return () => clearTimeout(timer);
  }, [swapped]);
  return swapped && !settled;
}

/**
 * The count the announcement names: a whole number of items, none for a count that is not one.
 */
export function itemCount(count: number): number {
  return Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
}

/**
 * The polite words said once the region's content lands after a wait, and empty while it waits.
 */
function useLoadedWords(busy: boolean, region: string, count: number): string {
  const translate = useTranslate();
  const [said, setSaid] = useState("");
  const waited = useRef(false);
  useEffect(() => {
    if (busy) {
      waited.current = true;
      setSaid("");
    } else if (waited.current) {
      waited.current = false;
      setSaid(translate("loading.region", { region, count: itemCount(count) }));
    }
  }, [busy, region, count, translate]);
  return said;
}

/**
 * The props of a `LoadingRegion`.
 */
export type LoadingRegionProps = {
  /**
   * True while the region's rows are being read.
   */
  readonly busy: boolean;
  /**
   * The region's name in the announcement ("Activity").
   */
  readonly region: string;
  /**
   * How many items landed, for the announcement.
   */
  readonly count: number;
  /**
   * The list's own row height, in pixels, which the skeleton's rows keep.
   */
  readonly rowHeight: number;
  /**
   * The region's content, drawn once it is not busy.
   */
  readonly children: ReactNode;
};

/**
 * A list region that may still be loading: its skeleton rows while busy, then its content faded
 * in over them and one announcement naming it and its `count` of items.
 */
export function LoadingRegion(props: LoadingRegionProps): ReactNode {
  const { shown, swapped } = useRegionShown(props.busy);
  const fading = useFading(swapped);
  const box = useBox();
  const said = useLoadedWords(props.busy, props.region, props.count);
  const content = shown === "content";
  return (
    <div
      className="grid min-h-0 flex-1 grid-cols-1 grid-rows-1"
      aria-busy={content ? undefined : true}
      data-loading-region={shown}
    >
      {content && !fading ? null : (
        <div
          ref={box.ref}
          aria-hidden="true"
          data-region-skeleton=""
          className={content ? `${LAYER} opacity-0` : LAYER}
        >
          {shown === "nothing" ? null : (
            <Skeleton
              shape="rows"
              width={box.width}
              height={box.height}
              rowHeight={props.rowHeight}
              count={rowsThatFit(box.height, props.rowHeight)}
            />
          )}
        </div>
      )}
      {content
        ? (
          <div data-region-content="" className={swapped ? `${LAYER} starting:opacity-0` : LAYER}>
            {props.children}
          </div>
        )
        : null}
      <p role="status" aria-live="polite" className="sr-only">{said}</p>
    </div>
  );
}
