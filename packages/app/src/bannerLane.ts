/**
 * @module
 * Where a banner across the top of the canvas may sit (#1185): the canvas less the chrome along its
 * edges (`safeArea` in canvasInsets.ts), with a gutter on each side, so a banner shown while a
 * panel is open stays beside the panel and inside both window edges. The banner is centered in
 * this lane and never wider than `BANNER_MAX_WIDTH`; its description drops under its title when
 * the lane is narrow.
 *
 * ```mermaid
 * flowchart LR
 *   PARTS["Panels and the rail register their rectangles"] --> INSETS["CanvasInsets"]
 *   INSETS --> SAFE["safeArea: the canvas less the parts along its edges"]
 *   SAFE --> LANE["bannerLane: offsets from each canvas edge"]
 *   LANE --> BANNER["PastBanner, centered in the lane"]
 * ```
 */
import { type RefObject, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { type CanvasInset, type CanvasInsets, footEndReach, safeArea } from "./canvasInsets.ts";

/**
 * The room kept between a banner and a canvas edge or a part along it, in pixels.
 */
export const BANNER_GUTTER = 12;

/**
 * The widest a banner over the canvas is drawn, in pixels.
 */
export const BANNER_MAX_WIDTH = 640;

/**
 * The narrowest lane a banner is kept in, in pixels. Below it the parts along the edges leave no
 * room, so the banner takes the whole canvas width less the gutters: covering a panel is better
 * than hiding the only way out of the view.
 */
export const BANNER_MIN_LANE = 240;

/**
 * A banner's lane as offsets from the canvas's left, right and top edges, in pixels.
 */
export interface BannerLane {
  readonly left: number;
  readonly right: number;
  readonly top: number;
}

/**
 * The lane for a canvas of `viewport` with `insets` over it. A canvas that cannot be measured,
 * or one with too little room left by its parts across or below the top, gives the whole canvas
 * less the gutters.
 */
export function bannerLane(
  viewport: { readonly width: number; readonly height: number },
  insets: readonly CanvasInset[],
): BannerLane {
  const whole = { left: BANNER_GUTTER, right: BANNER_GUTTER, top: BANNER_GUTTER };
  const width = Number.isFinite(viewport.width) ? viewport.width : 0;
  if (width <= 0) return whole;
  const safe = safeArea(viewport, insets);
  const left = safe.x + BANNER_GUTTER;
  const right = width - (safe.x + safe.w) + BANNER_GUTTER;
  // No room across, or none below the parts along the top: the banner covers rather than hides.
  if (width - left - right < BANNER_MIN_LANE || safe.h <= 0) return whole;
  return { left, right, top: safe.y + BANNER_GUTTER };
}

/**
 * Nothing to hear, for a banner drawn without insets.
 */
function hearNothing(): () => void {
  return () => {};
}

const NO_INSETS: readonly CanvasInset[] = Object.freeze([]);

/**
 * The size of `surface`, measured again whenever it changes size; zero until it is on screen.
 */
function useSurfaceSize(
  surface: RefObject<HTMLElement | null> | undefined,
): { readonly width: number; readonly height: number } {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const element = surface?.current ?? null;
    if (element === null || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const box = element.getBoundingClientRect();
      setSize((known) =>
        known.width === box.width && known.height === box.height
          ? known
          : { width: box.width, height: box.height }
      );
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, [surface]);
  return size;
}

/**
 * The lane for a banner over `surface`, following the parts registered in `insets` and the
 * canvas's size. Without either, the whole canvas less the gutters.
 */
export function useBannerLane(
  insets: CanvasInsets | null | undefined,
  surface: RefObject<HTMLElement | null> | undefined,
): BannerLane {
  return useCanvasLane(insets, surface).lane;
}

/**
 * The lane over `surface`, as useBannerLane finds it, the canvas's width (zero until it is on
 * screen) and how far the bottom end corner's parts reach in from its right edge.
 */
export function useCanvasLane(
  insets: CanvasInsets | null | undefined,
  surface: RefObject<HTMLElement | null> | undefined,
): { readonly lane: BannerLane; readonly width: number; readonly footEnd: number } {
  // One subscribe function per registry, so a render does not subscribe again.
  const subscribe = useMemo(
    () => insets === null || insets === undefined ? hearNothing : insets.subscribe.bind(insets),
    [insets],
  );
  const parts = useSyncExternalStore(
    subscribe,
    () => insets?.list() ?? NO_INSETS,
    () => NO_INSETS,
  );
  const size = useSurfaceSize(surface);
  return { lane: bannerLane(size, parts), width: size.width, footEnd: footEndReach(size, parts) };
}

/**
 * Where a part centered along the bottom of the canvas (the Ask an agent bar, #1442) sits: null
 * while it fits centered on the canvas inside `lane`, so it stays where it always is; otherwise
 * the middle of the lane, as an offset from the canvas's left edge, and the lane's width as the
 * most it may take, so a panel open at the side never covers it. A canvas not yet measured keeps
 * it centered.
 */
export function laneMiddle(
  width: number,
  lane: BannerLane,
  wide: number,
): { readonly middle: number; readonly room: number } | null {
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(wide)) return null;
  const half = Math.min(Math.max(wide, 0), width) / 2;
  const start = lane.left;
  const end = width - lane.right;
  if (width / 2 - half >= start && width / 2 + half <= end) return null;
  return { middle: (start + end) / 2, room: Math.max(0, end - start) };
}
