/**
 * @module
 * A sticky's author line on the page (#206, ADR-0185): who last changed its text, at its bottom
 * left in 11 px muted type, while its person has Show author on. The card and the editor both draw
 * it, from the same label (`authorLabel`) and the same room (`stickyAuthorRoom`) the canvas fits
 * and draws with, so the name sits where the canvas and an exported image put it. The name is
 * drawn as text, never as markup, and isolated from the direction of the text round it.
 */
import type { ReactNode } from "react";
import { authorLabel } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { stickyShowsAuthor } from "./stickyDrawing.ts";
import { stickyAuthorLineStyle } from "./stickyFittedText.ts";
import { STICKY_AUTHOR_WORDS } from "./stickyWords.ts";

/**
 * The author line of a sticky, or nothing while it shows none. The full label is its tooltip, for
 * a name the line cut with an ellipsis.
 */
export function StickyAuthorLine(
  props: { readonly block: Pick<SceneBlock, "w" | "style" | "author"> },
): ReactNode {
  const { block } = props;
  if (!stickyShowsAuthor(block.style)) return null;
  const label = authorLabel(block.author, STICKY_AUTHOR_WORDS);
  return (
    <div data-sticky-author="" title={label} style={stickyAuthorLineStyle(block)}>
      {label}
    </div>
  );
}
