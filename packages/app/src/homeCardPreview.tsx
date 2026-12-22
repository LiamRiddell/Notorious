/**
 * @module
 * A board card on Home with the board's cached preview picture (#160, ADR-0266). The kit's
 * `BoardCard` draws a stylised miniature (notes, tiles, an empty canvas) in a preview box and has
 * no slot for a picture, so this card puts the picture into that box itself through a portal: the
 * kit still draws the title, the menu, the star and the states. The kit's miniature never shows
 * for a board that can have a picture (`miniatureUnder`, ADR-0567): while the picture is read the
 * box holds a skeleton, once the core has answered none it is the dotted canvas alone, and once the
 * picture arrives it shows the board's real picture and nothing made up (#1226). Only a board with
 * nothing on it keeps the kit's empty state. When the kit gains an image preview this wrapper goes
 * and the picture is passed to it.
 *
 * A card reads its picture only once it is near the screen (`useNearScreen`), through
 * `CardPreviews`, so a project of a thousand boards asks for the few on show. The picture is an
 * `<img>` from an address the page owns, aria-hidden like the miniature (the board's name and
 * meta line are what a screen reader gets), never markup.
 */
import {
  type ComponentProps,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import type { PreviewLook } from "@notorious/protocol";
import { Nui } from "@notorious/ui/kit";
import { CardPreviews, pngAddress } from "./cardPreviews.ts";
import { onPreviewChanged } from "./previewEvents.ts";

/**
 * How the app reads a board's cached picture in a look: the core's answer to
 * `app.board.preview.read` as it came, or a throw.
 */
export type PreviewReader = (board: string, look: PreviewLook) => Promise<unknown>;

/**
 * How the app asks the core to paint a board's picture in the background: the registered command
 * `app.board.preview.paint`.
 */
export type PreviewPainter = (board: string) => Promise<unknown>;

/**
 * How far past the screen a card still counts as near, in pixels.
 */
export const NEAR_PX = 300;

/**
 * The selector of the kit card's preview box.
 */
export const PREVIEW_BOX = ".nui-board-card__preview";

/**
 * The previews of Home's cards over a way to read a board's picture, or null when the app offers
 * none: made once for as long as there is a reader, however often Home draws again, and closed
 * (every address let go) when Home goes.
 */
export function useCardPreviews(
  read: PreviewReader | undefined,
  paint?: PreviewPainter,
): CardPreviews | null {
  const reader = useRef(read);
  reader.current = read;
  const painter = useRef(paint);
  painter.current = paint;
  const offered = read !== undefined;
  const [previews, setPreviews] = useState<CardPreviews | null>(null);
  useEffect(() => {
    if (!offered) return;
    const made = new CardPreviews({
      read: (board, look) => reader.current?.(board, look) ?? Promise.resolve(null),
      address: pngAddress,
      revoke: (url) => URL.revokeObjectURL(url),
      paint: (board) => painter.current?.(board) ?? Promise.resolve(null),
    });
    setPreviews(made);
    // A picture painted in the background replaces the miniature of its card (ADR-0280).
    const stop = onPreviewChanged((board) => made.invalidate(board));
    return () => {
      stop();
      setPreviews(null);
      made.close();
    };
  }, [offered]);
  return previews;
}

/**
 * Whether the element is near the screen, kept true once it has been: a card that scrolled past
 * keeps its picture. A page with no observer (a server render, tests) counts every card as near.
 */
export function useNearScreen(ref: RefObject<HTMLElement | null>): boolean {
  const observed = typeof IntersectionObserver !== "undefined";
  const [near, setNear] = useState(!observed);
  useEffect(() => {
    const element = ref.current;
    if (near || element === null || typeof IntersectionObserver === "undefined") return;
    const watch = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setNear(true);
    }, { rootMargin: `${NEAR_PX}px` });
    watch.observe(element);
    return () => watch.disconnect();
  }, [ref, near]);
  return near;
}

/**
 * Where a card's picture stands: `loading` until the core has answered for the board (the card
 * shows a skeleton in the picture's own box), `ready` once it has a picture, `none` when it
 * answered that the board has none, was damaged or could not be reached (the preview box is the
 * kit's dotted canvas alone, with no skeleton, since nothing is being read: a board with nothing on
 * it keeps the kit's empty state, one with content waits for the idle painter, ADR-0567), and for
 * a card with no board or no previews to ask.
 */
export type CardPicturePhase = "loading" | "ready" | "none";

/**
 * A card's picture: its address once read, or null, and where the read stands.
 */
export interface CardPictureState {
  readonly url: string | null;
  readonly phase: CardPicturePhase;
}

/**
 * The picture of a board in `look` once read, and where the read stands. A look that changes asks
 * again. A card that is not near the screen has not asked yet and is `loading`, so the box holds
 * one skeleton until the picture arrives instead of a made-up miniature that is swapped out.
 */
export function useCardPicture(
  previews: CardPreviews | null,
  board: string | null,
  look: PreviewLook,
  near: boolean,
): CardPictureState {
  const [state, setState] = useState<CardPictureState>(
    () => cardPictureStart(previews, board),
  );
  useEffect(() => followCardPicture(previews, board, look, near, setState), [
    previews,
    board,
    look,
    near,
  ]);
  return state;
}

/**
 * Where a card's picture starts: `none` with no board or no previews to ask, else `loading`.
 */
export function cardPictureStart(
  previews: CardPreviews | null,
  board: string | null,
): CardPictureState {
  return { url: null, phase: previews === null || board === null ? "none" : "loading" };
}

/**
 * Follows one board's picture in `look`, telling `set` each state it comes to, and answers the
 * function that stops it. This is the logic of `useCardPicture`, apart from React so it can be
 * tested: no board or previews is `none`; a card not near the screen is `loading` (it has not
 * asked); a near card shows a kept picture at once, is `loading` while the core has not answered,
 * and settles on the answer (`ready` with a picture, `none` without). A board or look that
 * changes is followed afresh, so a previous board's picture never stays under a new card, and a
 * picture painted in the background is read again when it arrives.
 */
export function followCardPicture(
  previews: CardPreviews | null,
  board: string | null,
  look: PreviewLook,
  near: boolean,
  set: (state: CardPictureState) => void,
): () => void {
  if (previews === null || board === null) {
    set({ url: null, phase: "none" });
    return () => {};
  }
  if (!near) {
    set({ url: null, phase: "loading" });
    return () => {};
  }
  let live = true;
  // The address on show in this follow: a picture painted again in the background replaces it in
  // place once the new answer arrives, so the image is never unmounted between the two (ADR-0267).
  let shown: string | null = null;
  const settle = (address: string | null) => {
    shown = address;
    set({ url: address, phase: address === null ? "none" : "ready" });
  };
  const read = () => {
    const kept = previews.peek(board, look);
    if (kept !== null) settle(kept);
    else if (previews.settled(board, look)) settle(null);
    else if (shown === null) set({ url: null, phase: "loading" });
    previews.request(board, look).then(
      (address) => {
        if (live) settle(address);
      },
      (error: unknown) => {
        // A read that threw for a reason that is not the core's: the watchdog is told, and the
        // card settles on none rather than waiting for good.
        reportError(error);
        if (live) settle(null);
      },
    );
  };
  read();
  // A picture painted in the background for this board is read when it arrives.
  const stop = previews.watch(board, read);
  return () => {
    live = false;
    stop();
  };
}

/**
 * The classes of a card's picture: it fills the preview box whole, and fades in over
 * `duration-swap` on `ease-standard` (none under reduced motion) from the box's dotted canvas,
 * which holds the same box, so nothing moves (§4.11.4, #1716).
 */
const PICTURE = "pointer-events-none absolute inset-0 h-full w-full select-none object-contain " +
  "transition-opacity duration-[var(--duration-swap)] ease-[var(--ease-standard)] " +
  "motion-reduce:transition-none";

/**
 * The picture, filling the card's preview box whole on the dotted canvas. It is clear until its
 * first picture has decoded, with the skeleton in its place meanwhile, then fades in; a later
 * picture for the same card replaces it in place with no second fade.
 */
export function CardPicture(props: { readonly url: string }): ReactNode {
  const [decoded, setDecoded] = useState(false);
  return (
    <>
      {decoded ? null : <CardPictureSkeleton />}
      <img
        src={props.url}
        alt=""
        aria-hidden="true"
        draggable={false}
        data-card-preview="picture"
        data-picture-shown={decoded ? "" : undefined}
        onLoad={() => setDecoded(true)}
        // A picture that cannot be read leaves the dotted canvas, never a broken image mark.
        onError={() => setDecoded(false)}
        className={decoded ? PICTURE : `${PICTURE} opacity-0`}
      />
    </>
  );
}

/**
 * The kit card's props with the miniature it draws under a picture: none once the picture has
 * arrived, so the picture is all the box shows (#1226). The picture is fitted whole, so where its
 * shape differs from the box's the box's own dotted canvas shows round it, never the stylised
 * tiles or notes, which drew a second, made-up board round the real one. A card with no picture
 * keeps its miniature as it was given, unless `blank` says its picture is awaited (being read, or
 * not yet painted): then the box is the same dotted canvas, so no made-up board is drawn.
 */
export function miniatureUnder(
  card: ComponentProps<typeof Nui.BoardCard>,
  url: string | null,
  blank = false,
): ComponentProps<typeof Nui.BoardCard> {
  // The kit draws "tiles" with no tiles as its dotted canvas alone: no shapes, no words. While the
  // picture is still being read it is the same canvas, so the miniature is never drawn and swapped.
  return url === null && !blank ? card : { ...card, preview: "tiles", blocks: [] };
}

/**
 * The quiet block a card draws in its preview box while its picture is read: the picture's own
 * place, inset from the box, in the skeleton color, with no shimmer and no spinner. It holds the
 * box the picture then fills, so nothing moves when the picture arrives (section 4.11.4, #1716).
 */
export function CardPictureSkeleton(): ReactNode {
  return (
    <span
      aria-hidden="true"
      data-card-preview="skeleton"
      className="pointer-events-none absolute inset-[10%] rounded-xs bg-skeleton"
    />
  );
}

/**
 * A board card showing the board's cached picture in place of the kit's miniature when there is
 * one. `board` is the board's document id, or null for a card that has none.
 */
export function PreviewedBoardCard(
  props: ComponentProps<typeof Nui.BoardCard> & {
    readonly previews: CardPreviews | null;
    readonly board: string | null;
    readonly look: PreviewLook;
    /**
     * The marks its wrapper takes for the motion of Home's boards: its step in the cascade of a
     * project's opening, or that it was just added or is leaving (`homeBoards.tsx`).
     */
    readonly marks?: {
      readonly "data-cascade"?: number;
      readonly "data-added"?: "";
      readonly "data-leaving"?: "";
      readonly inert?: boolean;
    };
  },
): ReactNode {
  const { previews, board, look, className, marks, ...card } = props;
  const wrapper = useRef<HTMLDivElement | null>(null);
  const near = useNearScreen(wrapper);
  const { url, phase } = useCardPicture(previews, board, look, near);
  // A card that can have a picture and has none shows its picture's place, never a made-up
  // miniature: a skeleton block while the picture is read, and the dotted canvas alone once the core
  // has answered none for a board with content (never opened here: ADR-0280 paints it when the app
  // is idle, and the picture then arrives). Only a board with nothing on it keeps the kit's empty
  // state once the core has answered, since it will never have a picture.
  const awaiting = previews !== null && board !== null && url === null &&
    (phase === "loading" || card.preview !== "empty");
  const [box, setBox] = useState<Element | null>(null);
  // The kit draws the preview box with the card; the picture is put into it once it exists.
  useLayoutEffect(() => {
    const found = wrapper.current?.querySelector(PREVIEW_BOX) ?? null;
    setBox((kept) => kept === found ? kept : found);
  });
  return (
    <div
      ref={wrapper}
      className="flex min-w-0"
      data-card-has-picture={url === null ? "no" : "yes"}
      {...marks}
      data-card-picture={phase}
    >
      <Nui.BoardCard
        {...miniatureUnder(card, url, awaiting)}
        className={`min-w-0 flex-1 ${className ?? ""}`.trim()}
      />
      {url !== null && box !== null ? createPortal(<CardPicture url={url} />, box) : null}
      {phase === "loading" && box !== null ? createPortal(<CardPictureSkeleton />, box) : null}
    </div>
  );
}
