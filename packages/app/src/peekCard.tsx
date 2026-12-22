/**
 * @module
 * The peek of a collapsed card (#771, ADR-0189): its body drawn read-only over the board while the
 * pointer rests on the card's header. The scene decides when a peek opens and closes and hands the
 * card layer a `DrawnPeek`; this component draws it. It sits in the card root outside the layer
 * the camera moves, placed in screen pixels at the collapsed card's top left, so it stays a size
 * a reader can read at any zoom. It takes no pointer, so the card under it keeps the hover.
 *
 * ```mermaid
 * flowchart LR
 *   SCENE["Scene: PeekIntent"] -->|"DrawnPeek, after the delay"| LAYER["KitCardLayer"]
 *   LAYER -->|"currentPeek"| PEEK["PeekCard (React)"]
 *   PEEK --> BODY["The kind's card body, open"]
 * ```
 */
import { type DrawnPeek } from "@notorious/canvas";
import { type ReactNode, useLayoutEffect, useRef } from "react";
import { animateSurface } from "@notorious/ui/motion";
import { BlockBoundary } from "./blocks/blockBoundary.tsx";
import { FallbackCard } from "./blocks/fallbackCard.tsx";
import { useViewLookup } from "./blocks/viewLookup.ts";
import { viewOfBlock } from "./placeholderView.ts";
import { kindNoun } from "./blocks/shared/kindNoun.ts";

/**
 * The smallest scale a peek is drawn at, whatever the board's zoom.
 */
export const PEEK_MIN_SCALE = 0.75;

/**
 * The largest scale a peek is drawn at, whatever the board's zoom.
 */
export const PEEK_MAX_SCALE = 1.5;

/**
 * The tallest a peek grows, in pixels, so a long body never covers the board.
 */
export const PEEK_MAX_HEIGHT = 480;

/**
 * The scale a peek is drawn at: the board's zoom kept between the smallest and largest scale. A
 * zoom that is not a finite number draws at full size.
 */
export function peekScale(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(PEEK_MAX_SCALE, Math.max(PEEK_MIN_SCALE, zoom));
}

/**
 * The peek, or nothing while none is open. Hidden from assistive technology: it repeats what the
 * card holds, and opening the card is how a reader gets to it.
 */
export function PeekCard(props: { readonly peek: DrawnPeek | null }): ReactNode {
  const { peek } = props;
  const view = viewOfBlock(useViewLookup(), peek?.card.block);
  const growing = useRef<HTMLDivElement>(null);
  const opened = peek?.card.block.id;
  // Each peek that opens grows from the top of the card, where its header is; a peek whose card
  // changes while it is open keeps still.
  useLayoutEffect(() => {
    const surface = growing.current;
    if (surface === null || typeof surface.animate !== "function") return;
    void animateSurface(surface, "peek.enter", { origin: "top left" });
  }, [opened]);
  if (peek === null) return null;
  const { card, screen } = peek;
  const scale = peekScale(peek.zoom);
  const Body = view?.card.Body ?? FallbackCard;
  return (
    <div
      aria-hidden="true"
      data-peek={card.block.id}
      className="pointer-events-none absolute top-0 left-0 overflow-hidden rounded-xl shadow-float"
      style={{
        transform: `translate(${screen.x}px, ${screen.y}px) scale(${scale})`,
        transformOrigin: "0 0",
        width: card.block.w,
        maxHeight: PEEK_MAX_HEIGHT,
      }}
    >
      <div ref={growing}>
        <BlockBoundary
          block={card.block}
          noun={kindNoun(card.block.kind)}
          part="card"
        >
          <Body block={card.block} results={card.results} />
        </BlockBoundary>
      </div>
    </div>
  );
}
