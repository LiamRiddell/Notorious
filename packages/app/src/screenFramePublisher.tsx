/**
 * @module
 * Publishes a board's screen frame (screenFrame.ts) for as long as the board is on screen and a
 * window layer is drawn: the canvas's rectangle in the window, measured again whenever the canvas
 * changes size, and the lane the chrome along its edges leaves (`useCanvasLane`). A ResizeObserver
 * reports the sizes and a window resize moves the canvas's corner, so a pan or a zoom measures
 * nothing. With no layer drawn (the plugin off) the component draws nothing and holds no observer,
 * no listener and no subscription beyond one boolean, so the board pays nothing for the frame.
 * When the board leaves the screen the frame goes with it, unless the next screen published its own.
 */
import { type ReactNode, type RefObject, useEffect, useId, useMemo, useState } from "react";
import type { Rect } from "@notorious/canvas";
import { useCanvasLane } from "./bannerLane.ts";
import type { CanvasInsets } from "./canvasInsets.ts";
import { useScreenFrameStore } from "./screenFrame.ts";

/**
 * Where `surface` is in the window, measured again when it changes size or the window does, or
 * null while it is not on screen.
 */
function useCanvasRect(surface: RefObject<HTMLElement | null>): Rect | null {
  const [rect, setRect] = useState<Rect | null>(null);
  useEffect(() => {
    const element = surface.current;
    if (element === null) return;
    const measure = () => {
      const box = element.getBoundingClientRect();
      setRect((known) =>
        known !== null && known.x === box.left && known.y === box.top && known.w === box.width &&
          known.h === box.height
          ? known
          : { x: box.left, y: box.top, w: box.width, h: box.height }
      );
    };
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    observer?.observe(element);
    globalThis.addEventListener("resize", measure);
    measure();
    return () => {
      observer?.disconnect();
      globalThis.removeEventListener("resize", measure);
    };
  }, [surface]);
  return rect;
}

/**
 * The measuring and publishing, mounted only while a layer is drawn.
 */
function Publishing(props: ScreenFramePublisherProps): null {
  const { board, insets, surface } = props;
  const owner = useId();
  const canvas = useCanvasRect(surface);
  const { lane: measured, footEnd } = useCanvasLane(insets, surface);
  // The lane is a new object on every read; only a change of its numbers is a new lane.
  const lane = useMemo(() => measured, [measured.left, measured.right, measured.top]);
  useEffect(() => {
    useScreenFrameStore.getState().publish(
      owner,
      canvas === null || insets === null ? null : { board, canvas, lane, footEnd, insets },
    );
  }, [owner, board, canvas, lane, footEnd, insets]);
  useEffect(() => () => useScreenFrameStore.getState().clear(owner), [owner]);
  return null;
}

/**
 * What a board hands the publisher.
 */
export interface ScreenFramePublisherProps {
  readonly board: string;
  readonly insets: CanvasInsets | null;
  readonly surface: RefObject<HTMLElement | null>;
}

/**
 * Publishes the frame of `board`'s canvas `surface` with its chrome `insets` while the screen is
 * mounted and a window layer is drawn; draws nothing.
 */
export function ScreenFramePublisher(props: ScreenFramePublisherProps): ReactNode {
  const wanted = useScreenFrameStore((state) => state.wanted);
  return wanted ? <Publishing {...props} /> : null;
}
