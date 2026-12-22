/**
 * @module
 * The only thing design mode draws over the page (ADR-0646): a ring in the accent color around the
 * picked element and a small tag with its name and the look shown ("Button · B: Quiet outline"). The
 * tag sits above the element and flips below it where there is no room above. Both are drawn in window
 * pixels, so they hold their size on screen at any zoom of the board, and neither takes a click.
 */
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import type { DesignMark } from "../designState.ts";
import { DESIGN_TAG, tagPlace } from "../designModel.ts";
import { usePresence } from "./primitives.tsx";

/**
 * What the marker needs.
 */
export interface DesignMarkerProps {
  readonly mark: DesignMark | null;
  /**
   * What the open dock leaves of the window; the tag stays inside it.
   */
  readonly area: { readonly width: number; readonly height: number; readonly left?: number };
  /**
   * How long the marker stays drawn for its exit; 0 under reduced motion.
   */
  readonly exitMs: number;
}

/**
 * How far the ring stands off the element's edge, in pixels.
 */
const RING_OFFSET = 4;

/**
 * The ring and the name tag of the picked element, with their exit.
 */
export function DesignMarker(props: DesignMarkerProps): ReactNode {
  const presence = usePresence(props.mark !== null, props.exitMs);
  const last = useRef<DesignMark | null>(null);
  if (props.mark !== null) last.current = props.mark;
  // The marker keeps its last place while it leaves.
  const mark = props.mark ?? last.current;
  const tag = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: DESIGN_TAG.height,
  });
  const label = mark?.label ?? "";
  useLayoutEffect(() => {
    const element = tag.current;
    if (element === null) return;
    const next = { width: element.offsetWidth, height: element.offsetHeight };
    setSize((held) => held.width === next.width && held.height === next.height ? held : next);
  }, [label, presence.mounted]);
  if (!presence.mounted || mark === null) return null;
  // An element that is not in the part of the window the panel leaves (scrolled away, or under the
  // panel) has no ring: the ring would float over the panel's words instead of marking anything.
  const centerX = mark.box.x + mark.box.width / 2;
  const centerY = mark.box.y + mark.box.height / 2;
  const inside = centerX >= (props.area.left ?? 0) && centerX < props.area.width && centerY >= 0 &&
    centerY < props.area.height;
  if (!inside) return null;
  const closing = presence.closing ? "true" : "false";
  // The tag is placed from the ring's outer edge, so the two never overlap.
  const outer = {
    x: mark.box.x - RING_OFFSET,
    y: mark.box.y - RING_OFFSET,
    width: mark.box.width + RING_OFFSET * 2,
    height: mark.box.height + RING_OFFSET * 2,
  };
  const place = tagPlace(outer, size, props.area, mark.blocked);
  return (
    <>
      <div
        className="design-ring"
        data-closing={closing}
        aria-hidden="true"
        style={{
          left: `${outer.x}px`,
          top: `${outer.y}px`,
          width: `${outer.width}px`,
          height: `${outer.height}px`,
        }}
      />
      <div
        className="design-tag"
        ref={tag}
        data-closing={closing}
        data-side={place.side}
        aria-hidden="true"
        style={{ left: `${place.left}px`, top: `${place.top}px` }}
      >
        {mark.label}
      </div>
    </>
  );
}
