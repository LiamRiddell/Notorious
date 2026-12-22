/**
 * @module
 *
 * One kit card: its drawing, its scaled content and the writing of its transform.
 */
import { watchOnPage } from "../cardWatch.ts";
import { memo, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { type DrawnCard, type LiveStyle, liveStyle, type SceneBlock } from "@notorious/canvas";
import { patchedStyle } from "@notorious/model/blocks";
import { DURATION } from "@notorious/ui";
import { BlockBoundary } from "../blocks/blockBoundary.tsx";
import { keepOutOfTabOrder } from "../cardTabOrder.ts";
import { FallbackCard } from "../blocks/fallbackCard.tsx";
import { useViewLookup } from "../blocks/viewLookup.ts";
import { viewOfBlock } from "../placeholderView.ts";
import { type FoldPlayer, playFold, prefersReducedMotion } from "../foldMotion.ts";
import { kindNoun } from "../blocks/shared/kindNoun.ts";
import { cardDimStyle, cardFlags, cardOpacity, cardPlacement } from "../cardPlacement.ts";
import { cardClip, drawsSame, type KitCardProps } from "./kitCardParts.ts";

/**
 * One card, placed on the board, drawn by its kind's view and reporting the height it was drawn
 * at when its kind grows with its text.
 */
export const KitCard = memo(function KitCard(props: KitCardProps): ReactNode {
  const { card, onHeight, onElement } = props;
  const { block, rect } = card;
  const view = viewOfBlock(useViewLookup(), block);
  const offsetTop = view?.card.offsetTop ?? 0;
  const measures = view?.card.measuresHeight === true;
  // A card whose stored height is a minimum is drawn at the height the scene draws it, and says
  // the height its content needs (ADR-0087).
  const minimum = measures && view?.card.heightIsMinimum === true;
  // Parts that are the same elements whatever the block holds are watched once (#1409).
  const reobserve = minimum && view?.card.steadyParts !== true;
  // The card is drawn at the size the scene draws it, so a resize shows while it is dragged.
  const sized = useMemo(
    () => drawnBlock(block, rect, measures && !minimum, card.fixesWidth === true),
    [block, rect.w, rect.h, measures, minimum, card.fixesWidth],
  );
  // A card as wide as its text (an auto-width text block) says its width too.
  const wide = view?.card.autoWidth?.(sized) === true;
  const box = useRef<HTMLDivElement>(null);
  // The height the card was last seen at, and the fold it plays when it collapses or expands.
  const seen = useRef<{ height: number; folded: boolean; playing: FoldPlayer | null }>({
    height: 0,
    folded: block.collapsed,
    playing: null,
  });
  useLayoutEffect(() => {
    const element = box.current;
    const was = seen.current;
    if (was.folded === block.collapsed) return;
    was.folded = block.collapsed;
    if (element === null || !measures) return;
    was.playing?.cancel();
    was.playing = playFold(element, was.height, element.offsetHeight);
  }, [block.collapsed, measures]);
  useEffect(() => {
    const element = box.current;
    if (element === null || !measures) return;
    const height = () => minimum ? contentHeight(element) : element.offsetHeight;
    const report = () => {
      seen.current.height = element.offsetHeight;
      onHeight(block.id, height(), wide ? element.offsetWidth : undefined);
    };
    return watchOnPage(element, minimum, report, contentParts);
  }, [block.id, measures, minimum, wide, onHeight, reobserve ? block : null]);
  useEffect(() => {
    onElement(block.id, box.current, offsetTop);
    return () => onElement(block.id, null);
  }, [block.id, offsetTop, onElement]);
  const { editing, surface } = props;
  // The card's own controls stay out of the Tab order, since the board is one Tab stop (#1244);
  // it runs after each draw, and React draws a card again only when what it shows changed. An
  // edit keeps its own keys.
  useLayoutEffect(() => {
    if (editing === undefined && box.current !== null) keepOutOfTabOrder(box.current);
  });
  useEffect(() => {
    if (editing === undefined || surface === undefined) return;
    surface(box.current);
    return () => surface(null);
  }, [editing, surface]);
  const Editor = view?.editing?.Editor ?? null;
  const Body = view?.card.Body ?? FallbackCard;
  const body = editing === undefined || Editor === null
    ? (
      <Body
        block={sized}
        results={card.results}
        {...(card.total === undefined ? {} : { total: card.total })}
        {...(card.activity === true ? { activity: true } : {})}
      />
    )
    : (
      <Editor
        block={block}
        results={card.results}
        session={editing.session}
        link={editing.link}
      />
    );
  return (
    <div
      ref={box}
      className={editing === undefined
        ? "absolute top-0 left-0"
        : "pointer-events-auto absolute top-0 left-0"}
      data-block={block.id}
      data-kind={view?.kind ?? "unknown"}
      {...cardFlags(card, editing !== undefined)}
      style={{
        transform: cardPlacement(card, offsetTop),
        transformOrigin: "0 0",
        width: wide ? "max-content" : rect.w,
        clipPath: cardClip(card, offsetTop),
        // A drawing the eraser has marked is drawn faint until it goes (#201), and a block a find does not match, at `dim-unmatched` (#1809).
        ...cardDimStyle(card.dimmed === true, card.enter !== undefined, prefersReducedMotion()),
        ...(card.enter === undefined ? {} : { opacity: cardOpacity(card) }),
      }}
    >
      <BlockBoundary
        block={block}
        noun={kindNoun(block.kind)}
        part={editing === undefined ? "card" : "editor"}
      >
        {card.scale === undefined
          ? body
          : <Scaled scale={card.scale} width={rect.w}>{body}</Scaled>}
      </BlockBoundary>
    </div>
  );
}, drawsSame);

/**
 * Runs `task` once the page is idle after the board first draws, or soon where the page cannot
 * say when it is idle; answers how to call it off.
 */
export function whenIdle(task: () => void): () => void {
  if (typeof requestIdleCallback === "function") {
    // Soon: the first edit of a new board waits for these (#2053), so idle may not wait 2 s.
    const handle = requestIdleCallback(task, { timeout: 250 });
    return () => cancelIdleCallback(handle);
  }
  const handle = setTimeout(task, DURATION["duration-fast"]);
  return () => clearTimeout(handle);
}

/**
 * The kit item a card's element holds (a Note), or the element itself.
 */
function itemOf(card: HTMLElement): HTMLElement {
  const item = card.querySelector(".nui-item");
  return item instanceof HTMLElement ? item : card;
}

/**
 * The parts of a card's kit item laid out down it: its children not taken out of the flow (the
 * kit's selection and state marks are placed over it).
 */
export function contentParts(card: HTMLElement): HTMLElement[] {
  const item = itemOf(card);
  const parts: HTMLElement[] = [];
  for (const child of item.children) {
    if (!(child instanceof HTMLElement)) continue;
    const position = getComputedStyle(child).position;
    if (position === "absolute" || position === "fixed" || child.offsetParent === null) continue;
    parts.push(child);
  }
  return parts;
}

/**
 * The height a card's content needs, whatever height it is held at (ADR-0087): the bottom of the
 * kit item's last part, with the room under it and the item's borders.
 */
export function contentHeight(card: HTMLElement): number {
  const item = itemOf(card);
  const style = getComputedStyle(item);
  const number = (value: string) => {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : 0;
  };
  const edges = number(style.borderTopWidth) + number(style.borderBottomWidth);
  const last = contentParts(card).at(-1);
  if (last === undefined) return edges + number(style.paddingTop) + number(style.paddingBottom);
  const below = number(getComputedStyle(last).marginBottom) + number(style.paddingBottom);
  return last.offsetTop + last.offsetHeight + below + edges;
}

/**
 * A card drawn `scale` times larger while a corner scales it whole (a text block, ADR-0079): laid
 * out at its own size, `width` / `scale` wide, and scaled from its top left corner, so its text
 * keeps its lines.
 */
function Scaled(
  props: { readonly scale: number; readonly width: number; readonly children: ReactNode },
): ReactNode {
  const { scale, width } = props;
  const usable = Number.isFinite(scale) && scale > 0;
  return (
    <div
      style={usable
        ? { transform: `scale(${scale})`, transformOrigin: "0 0", width: width / scale }
        : undefined}
    >
      {props.children}
    </div>
  );
}

/**
 * The block as its card is drawn now: the width the scene draws it at, which a resize changes
 * before the board does, and the height too for a card whose height is not measured from its
 * content (a frame); with `fixesWidth`, a text block whose side is being dragged, drawn at a
 * fixed width (ADR-0079). The block itself when nothing differs, so an unchanged card keeps its
 * identity.
 */
export function drawnBlock(
  block: SceneBlock,
  rect: { readonly w: number; readonly h: number },
  measuresHeight: boolean,
  fixesWidth = false,
): SceneBlock {
  const w = Number.isFinite(rect.w) && rect.w > 0 ? rect.w : block.w;
  const h = !measuresHeight && Number.isFinite(rect.h) && rect.h > 0 ? rect.h : block.h;
  const style = fixesWidth ? patchedStyle(block.style, { widthMode: "fixed" }) : block.style;
  if (w === block.w && h === block.h && !fixesWidth) return block;
  return { ...block, w, h, style };
}

/**
 * Whether two cards draw the same content at the same size, so only their place differs.
 */
export function sameDrawing(one: DrawnCard, other: DrawnCard): boolean {
  return one.block === other.block && one.results === other.results &&
    one.total === other.total && one.rect.w === other.rect.w && one.rect.h === other.rect.h;
}

/**
 * What the card layer writes to an element it moves: its transform, and a custom property.
 * A page element has both; a test can give a plain stand-in.
 */
export interface CardElement {
  readonly style: {
    transform: string;
    setProperty(name: string, value: string): void;
  };
  /**
   * A page element's attributes and document, through which the layer's own element is moved by
   * a stylesheet rule (`liveStyle`) rather than by its style attribute (#159).
   */
  setAttribute?(name: string, value: string): void;
  removeAttribute?(name: string): void;
  readonly ownerDocument?: unknown;
  readonly id?: string;
}

/**
 * Where the layer writes its element's transform: a stylesheet rule naming it on a page, its
 * own style on a stand-in.
 */
export function transformWriter(element: CardElement): LiveStyle {
  const { setAttribute, ownerDocument } = element;
  if (setAttribute === undefined || ownerDocument === undefined) {
    return {
      style: { setProperty: (_name, value) => void (element.style.transform = value) },
      release: () => {},
    };
  }
  return liveStyle({
    style: element.style,
    setAttribute: (name, value) => setAttribute.call(element, name, value),
    ownerDocument,
  });
}
