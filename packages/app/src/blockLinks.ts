/**
 * @module
 * Links to blocks (#225, ADR-0118). Copy link writes the address of the selected blocks
 * (`readBlockLink`'s form) to the clipboard as text and as an anchor titled by the first block's
 * name, and says so; given ids, as a Frames panel row's Copy link gives its frame's (#1309), it
 * links those blocks and leaves the selection alone, refusing the copy when one is not on the
 * board. Go to block opens the board a link names: on this board it selects the
 * blocks still here, fits them with the eased zoom and rings them for a second; another board in
 * this vault opens and does the same once loaded; a board not in the vault is refused. The board
 * screen and the story harness both act through these.
 *
 * ```mermaid
 * flowchart LR
 *   COPY["Copy link"] --> FORMAT["formatBlockLink"] --> CLIP["Clipboard: text and anchor"]
 *   GO["Go to block"] --> HERE{"This board?"}
 *   HERE -->|"yes"| SHOW["Select, fit, ring"]
 *   HERE -->|"in the vault"| OPEN["Open it, then select, fit, ring"]
 *   HERE -->|"no"| REFUSE["Not in this vault"]
 * ```
 */
import { type BoardMessage, failure } from "./boardMessage.ts";
import type { SceneBlock } from "@notorious/canvas";
import { escapeMarkup } from "@notorious/common";
import { formatBlockLink, readBlockLink } from "@notorious/protocol";
import { blockName } from "./boardMirror.ts";

/**
 * What Copy link says once the link is on the clipboard.
 */
export const LINK_COPIED = "Link copied";

/**
 * What Copy link says when nothing is selected.
 */
export const SELECT_TO_COPY_LINK = "Select blocks to copy a link to them";

/**
 * What Copy link says when the clipboard refused the link.
 */
export const LINK_UNWRITTEN = "The link could not be copied";

/**
 * What Copy link says when blocks it was asked to link by id are not on the board (#1309), as a
 * frame removed while its Frames panel menu was open is not: nothing is copied.
 */
export function goneToCopyWords(gone: number, all: number): string {
  if (gone >= all) {
    return all === 1
      ? "That block is no longer on the board"
      : "Those blocks are no longer on the board";
  }
  return gone === 1
    ? "1 of those blocks is no longer on the board"
    : `${gone} of those blocks are no longer on the board`;
}

/**
 * What Copy id says once the ids are on the clipboard (#227).
 */
export const IDS_COPIED = "Copied";

/**
 * What Copy id says when nothing is selected.
 */
export const SELECT_TO_COPY_ID = "Select blocks to copy their ids";

/**
 * What Copy id says when the clipboard refused the ids.
 */
export const IDS_UNWRITTEN = "The ids could not be copied";

/**
 * What Go to block says when the link's board is not in this vault.
 */
export const NOT_IN_VAULT = "That board is not in this vault";

/**
 * What Go to block says when some or all of the linked blocks have gone.
 */
export function goneWords(gone: number, all: number): string {
  if (gone >= all) {
    return all === 1
      ? "The linked block is no longer on the board"
      : "The linked blocks are no longer on the board";
  }
  return gone === 1
    ? "1 linked block is no longer on the board"
    : `${gone} linked blocks are no longer on the board`;
}

/**
 * The text and HTML Copy link writes: the address, and an anchor to it titled by `name`.
 */
export function linkClipboard(
  link: string,
  name: string,
): { readonly text: string; readonly html: string } {
  return { text: link, html: `<a href="${escapeMarkup(link)}">${escapeMarkup(name)}</a>` };
}

/**
 * What Copy link needs from the board: its id, the selection, its blocks, the clipboard and the
 * status line.
 */
export interface CopyLinkHost {
  readonly board: string;
  readonly selection: readonly string[];
  block(id: string): Pick<SceneBlock, "kind" | "title" | "text"> | undefined;
  write(text: string, html: string): Promise<boolean>;
  say(message: BoardMessage): void;
  notify(message: string): void;
}

/**
 * What copying an address that is not a block link needs: the clipboard and the status line.
 */
export interface CopyAddressHost {
  write(text: string, html: string): Promise<boolean>;
  say(message: BoardMessage): void;
  notify(message: string): void;
}

/**
 * Copies `address` to the clipboard as text and as an anchor titled `name`, saying so (#1834): a
 * comment thread's link is written the way a block link is. False when there is nothing to copy.
 */
export function copyAddress(host: CopyAddressHost, address: string, name: string): boolean {
  if (address === "") return false;
  const { text, html } = linkClipboard(address, name);
  void host.write(text, html).then((written) =>
    written ? host.notify(LINK_COPIED) : host.say(failure(LINK_UNWRITTEN))
  );
  return true;
}

/**
 * What Copy id needs from the board: the selection, the clipboard and the status line.
 */
export interface CopyIdsHost {
  readonly selection: readonly string[];
  write(text: string, html: string): Promise<boolean>;
  say(message: BoardMessage): void;
  notify(message: string): void;
}

/**
 * Copies the ids of the selected blocks, one to a line in the order selected, as text (#227);
 * false when nothing is selected. An id is the plain text the board gave it, so the HTML is
 * the same words with the characters markup reads escaped.
 */
export function copyBlockIds(host: CopyIdsHost): boolean {
  if (host.selection.length === 0) {
    host.say(failure(SELECT_TO_COPY_ID));
    return false;
  }
  const text = host.selection.join("\n");
  const html = escapeMarkup(text).replaceAll("\n", "<br>");
  void host.write(text, html).then((written) =>
    written ? host.notify(IDS_COPIED) : host.say(failure(IDS_UNWRITTEN))
  );
  return true;
}

/**
 * Copies a link to the selected blocks, or to `ids` when given (#1309); false when there is
 * nothing to link, or when one of `ids` is not on the board, which is said and copies nothing.
 */
export function copyBlockLink(host: CopyLinkHost, ids?: readonly string[]): boolean {
  if (ids !== undefined) {
    const unique = [...new Set(ids)];
    const gone = unique.filter((id) => host.block(id) === undefined).length;
    if (gone > 0) {
      host.say(failure(goneToCopyWords(gone, unique.length)));
      return false;
    }
  }
  const blocks = ids ?? host.selection;
  const link = formatBlockLink(host.board, blocks);
  const first = blocks.map((id) => host.block(id)).find((block) => block !== undefined);
  if (link === undefined || first === undefined) {
    host.say(failure(SELECT_TO_COPY_LINK));
    return false;
  }
  const { text, html } = linkClipboard(link, blockName(first));
  void host.write(text, html).then((written) =>
    written ? host.notify(LINK_COPIED) : host.say(failure(LINK_UNWRITTEN))
  );
  return true;
}

/**
 * What Go to block needs: this board's id and blocks, how to show them, and how to open another
 * board of this vault at blocks.
 */
export interface GoToHost {
  readonly board: string;
  has(id: string): boolean;
  show(ids: readonly string[]): void;
  say(message: BoardMessage): void;
  /**
   * Opens another board of the vault at `blocks`; false when the vault has no such board.
   */
  openAt(board: string, blocks: readonly string[]): boolean;
  /**
   * Told once, just before blocks of this board are shown, so the view being left can go on the
   * way back (#1253). Not told when none of the blocks is left to show.
   */
  leaving?(): void;
}

/**
 * Goes to `blocks` on `board`; false when nothing could be shown.
 */
export function goToBlocks(host: GoToHost, board: string, blocks: readonly string[]): boolean {
  const link = readBlockLink(formatBlockLink(board, blocks));
  if (link === undefined) return false;
  if (link.board !== host.board) {
    if (host.openAt(link.board, link.blocks)) return true;
    host.say(failure(NOT_IN_VAULT));
    return false;
  }
  return showHere(host, link.blocks);
}

/**
 * Shows the blocks of a link that are still on the board, saying how many have gone.
 */
export function showHere(
  host: Pick<GoToHost, "has" | "show" | "say" | "leaving">,
  blocks: readonly string[],
): boolean {
  const here = blocks.filter((id) => host.has(id));
  if (here.length < blocks.length) {
    host.say(failure(goneWords(blocks.length - here.length, blocks.length)));
  }
  if (here.length === 0) return false;
  host.leaving?.();
  host.show(here);
  return true;
}
