/**
 * @module
 * How a link card's view is planned (#182, ADR-0270). `board.link.convert` gives each link card
 * named the view asked for: `embed` stores `style.linkView` and makes the card 16:9, its width,
 * left and top kept, so the player over it fits exactly; `card` takes a stored view away and
 * gives an embed back the plain card's height. A card already in the view, at that height, is left
 * out, so a switch that changes nothing has no seq. Refused whole with `missing` for a block that
 * is not there and `bad_block` for one that is not a link card, and, for `embed`, for a card whose
 * address is not a YouTube, Vimeo or Loom video. A card locked in place, or held by someone else,
 * is refused by the board, by name.
 *
 * `planResizeKept` is `board.block.resize` for such a card: a card in embed view keeps 16:9, so
 * its height follows the width asked for.
 *
 * ```mermaid
 * flowchart LR
 *   IDS["ids, view"] --> CHECK{"Each a link card?"}
 *   CHECK -->|"no"| REFUSE["Refused: missing or bad_block"]
 *   CHECK -->|"yes"| VIDEO{"embed: a listed video?"}
 *   VIDEO -->|"no"| REFUSE
 *   VIDEO -->|"yes"| SAME{"Already that view and height?"}
 *   SAME -->|"yes"| SKIP["Left out"]
 *   SAME -->|"no"| EDITS["style, resize: width kept"]
 * ```
 */
import type { Board } from "@notorious/model";
import {
  type Block,
  blockDefinition,
  embedCardHeight,
  LINK_CARD,
  linkCardEmbed,
  linkCardView,
  newLinkCardSize,
} from "@notorious/model/blocks";
import type { BoardOperation, LinkView } from "@notorious/protocol";
import { CommandError } from "./registry.ts";

/**
 * The link card `id` on the board, refused with `missing` for no block and `bad_block` for a
 * block of another kind.
 */
function linkCardOf(board: Board, id: string): Block {
  const block = board.block(id);
  if (block === undefined) throw new CommandError("missing", `ids: no block ${id}`);
  if (block.kind !== LINK_CARD.kind) {
    const noun = blockDefinition(block.kind)?.noun.indefinite ?? "this block";
    throw new CommandError("bad_block", `ids: block ${id} is ${noun}, not a link card`);
  }
  return block;
}

/**
 * The edits that give card `block` the view `view`: its stored view when that changes, its height
 * when it changes. The width, the left and the top stay.
 */
function reviewCard(block: Block, view: LinkView): BoardOperation[] {
  const stored = block.style.linkView;
  if (view === "embed") {
    const edits: BoardOperation[] = [];
    if (stored !== "embed") {
      edits.push({ action: "style", id: block.id, style: Object.freeze({ linkView: "embed" }) });
    }
    const h = embedCardHeight(block.w);
    if (h !== block.h) edits.push({ action: "resize", id: block.id, w: block.w, h });
    return edits;
  }
  // A card that was never an embed keeps the height it has.
  if (stored === undefined) return [];
  const back: BoardOperation[] = [
    { action: "style", id: block.id, style: Object.freeze({ linkView: null }) },
  ];
  // Back to the height a new card for its address has: the reference whiteboard's, with room for a
  // video's thumbnail.
  const height = newLinkCardSize(block.href).h;
  if (block.h !== height) {
    back.push({ action: "resize", id: block.id, w: block.w, h: height });
  }
  return back;
}

/**
 * The edits that give each link card of `ids` the view `view`. Every card is checked before any
 * edit is planned, so a refusal leaves the board as it was.
 */
export function planLinkConvert(
  board: Board,
  ids: readonly string[],
  view: LinkView,
): BoardOperation[] {
  const cards = ids.map((id) => linkCardOf(board, id));
  if (view === "embed") {
    for (const card of cards) {
      if (linkCardEmbed(card) === undefined) {
        throw new CommandError(
          "bad_block",
          `ids: block ${card.id} is not a YouTube, Vimeo or Loom video, so it cannot be an embed`,
        );
      }
    }
  }
  return cards.flatMap((card) => reviewCard(card, view));
}

/**
 * The edits that set block `id`'s size to `w` by `h` when it is a link card in embed view: its
 * height is its width over 16:9, whatever `h` asked for. Undefined for any other block, which is
 * resized as asked.
 */
export function planResizeKept(
  board: Board,
  id: string,
  w: number,
): BoardOperation[] | undefined {
  // Only a link card is read whole, so resizing many other blocks reads none of them (#1324).
  if (board.kindOf(id) !== LINK_CARD.kind) return undefined;
  const block = board.block(id);
  if (block === undefined || block.kind !== LINK_CARD.kind) return undefined;
  if (linkCardView(block) !== "embed") return undefined;
  return [{ action: "resize", id, w, h: embedCardHeight(w) }];
}
