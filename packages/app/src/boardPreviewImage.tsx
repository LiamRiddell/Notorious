/**
 * @module
 * The board's cached preview picture while the board opens (#160, ADR-0264): the small picture of
 * the whole board, drawn where the opening camera shows it, under the Loading pill and over the
 * empty canvas. It takes no pointer events, so the board can be panned and zoomed through it, and
 * it hides from assistive technology, since the board's blocks are what is read. When the first
 * blocks are on the canvas it fades out over `duration-swap` (none when the reader asks for reduced
 * motion), and the board screen takes it away.
 */
import { memo, type ReactNode } from "react";
import { FADE_MS, type PreviewView } from "./boardPreview.ts";
import { useBoardStore } from "./store/boardStore.ts";

/**
 * The picture for one view of the preview; nothing for none.
 */
export function BoardPreviewImageView(props: { readonly view: PreviewView | null }): ReactNode {
  const { view } = props;
  if (view === null) return null;
  const { placement } = view;
  return (
    <img
      src={view.url}
      alt=""
      aria-hidden="true"
      draggable={false}
      data-board-preview={view.fading ? "fading" : "shown"}
      className="pointer-events-none absolute z-[var(--z-float)] max-w-none select-none transition-opacity ease-[var(--ease-out-strong)] motion-reduce:transition-none"
      style={{
        left: placement.left,
        top: placement.top,
        width: placement.width,
        height: placement.height,
        opacity: view.fading ? 0 : 1,
        transitionDuration: `${FADE_MS}ms`,
      }}
    />
  );
}

/**
 * The picture for the open board, read from the store.
 */
export const BoardPreviewImage = memo(function BoardPreviewImage(): ReactNode {
  const view = useBoardStore((state) => state.boardPreview);
  return <BoardPreviewImageView view={view} />;
});
