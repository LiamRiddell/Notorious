/**
 * @module
 * The one banner lane (design specification §4.10.2, #1714): every banner and pill across the top
 * joins it rather than placing itself. On a board the lane sits under the top islands,
 * `chrome-inset` + `control-xl` + `chrome-gap` from the board's top, between the parts along the
 * board's sides (bannerLane.ts), centered and at most `palette-width` 640; on any other screen it
 * sits `chrome-gap` under the title bar. Several stack `chrome-gap` apart, the newest at the top,
 * and each enters from the top over `duration-base` on `ease-out-strong`.
 *
 * ```mermaid
 * flowchart LR
 *   BANNER["A banner: BannerSlot"] --> FIND{"A board's lane on the page?"}
 *   FIND -->|"yes"| BOARD["BannerLaneHost under the top islands"]
 *   FIND -->|"no"| WINDOW["The window's lane under the title bar"]
 * ```
 */
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { type CanvasInsets, joinedRect, restingRect } from "./canvasInsets.ts";
import { useBannerLane } from "./bannerLane.ts";

/**
 * The window's lane, made once on the page's body; null off the page.
 */
function windowLane(): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const known = document.querySelector<HTMLElement>("[data-banner-lane='window']");
  if (known !== null) return known;
  const lane = document.createElement("div");
  lane.dataset["bannerLane"] = "window";
  lane.className = "nui-banner-lane";
  document.body.append(lane);
  return lane;
}

/**
 * The board lanes on the page, told when one comes or goes.
 */
const BOARD_LANES: { lane: HTMLElement | null; readonly hearers: Set<() => void> } = {
  lane: null,
  hearers: new Set(),
};

/**
 * Follows the board's lane coming and going.
 */
function hearLanes(hear: () => void): () => void {
  BOARD_LANES.hearers.add(hear);
  return () => BOARD_LANES.hearers.delete(hear);
}

/**
 * Sets the board's lane and tells every banner.
 */
function setBoardLane(lane: HTMLElement | null): void {
  if (BOARD_LANES.lane === lane) return;
  BOARD_LANES.lane = lane;
  for (const hear of BOARD_LANES.hearers) hear();
}

/**
 * Registers the room the banners in `lane` take, as one floating part of the board's insets, so
 * the context toolbar keeps clear of them (#3135). The lane itself is as wide as the canvas
 * allows, so the part is the box around the banners, not the lane. It is measured again when a
 * banner comes, goes or changes size, and taken away with the lane.
 */
function useBannerInset(
  insets: CanvasInsets | null,
  surface: RefObject<HTMLElement | null>,
  lane: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    const element = lane.current;
    const canvas = surface.current;
    if (insets === null || element === null || canvas === null) return;
    if (typeof ResizeObserver === "undefined" || typeof MutationObserver === "undefined") return;
    // Each banner is read where it rests, never mid-way through its enter from the top.
    const measure = () => {
      const origin = canvas.getBoundingClientRect();
      const rects = [...element.children].map((banner) => {
        const box = banner.getBoundingClientRect();
        const shift = new DOMMatrixReadOnly(getComputedStyle(banner).transform);
        return restingRect(
          { x: box.left - origin.left, y: box.top - origin.top, w: box.width, h: box.height },
          shift.e,
          shift.f,
        );
      });
      const joined = joinedRect(rects);
      insets.register("banners", joined === null ? null : { rect: joined, edge: "none" });
    };
    const sizes = new ResizeObserver(measure);
    const watchBanners = () => {
      sizes.disconnect();
      sizes.observe(canvas);
      for (const banner of element.children) sizes.observe(banner);
      measure();
    };
    const arrivals = new MutationObserver(watchBanners);
    arrivals.observe(element, { childList: true });
    watchBanners();
    return () => {
      sizes.disconnect();
      arrivals.disconnect();
      insets.register("banners", null);
    };
  }, [insets, surface, lane]);
}

/**
 * The board's lane: under the top islands, between the parts along the sides.
 */
export function BannerLaneHost(
  props: {
    readonly insets: CanvasInsets | null;
    readonly surface: RefObject<HTMLDivElement | null>;
  },
): ReactNode {
  const lane = useBannerLane(props.insets, props.surface);
  const element = useRef<HTMLDivElement | null>(null);
  // One function for the life of the lane, so a render never takes the lane away and puts it back.
  const keepLane = useCallback((node: HTMLDivElement | null) => {
    element.current = node;
    setBoardLane(node);
  }, []);
  useBannerInset(props.insets, props.surface, element);
  return (
    <div
      ref={keepLane}
      data-banner-lane="board"
      className="nui-banner-lane"
      style={{ left: lane.left, right: lane.right }}
    />
  );
}

/**
 * A banner in the lane: the board's while a board shows, else the window's. Off the page it is
 * drawn where it stands.
 */
export function BannerSlot(
  props: { readonly name: string; readonly children: ReactNode },
): ReactNode {
  const board = useSyncExternalStore(hearLanes, () => BOARD_LANES.lane, () => null);
  const banner = (
    <div className="nui-banner-slot" data-banner-slot={props.name}>
      {props.children}
    </div>
  );
  const lane = board ?? windowLane();
  return lane === null ? banner : createPortal(banner, lane);
}
