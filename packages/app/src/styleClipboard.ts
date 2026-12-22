/**
 * @module
 * The person's copy of a style (#127, ADR-0183): Copy style (Ctrl+Alt+C, the menus' row) keeps
 * the style the first selected block shows, its kind and every field its kind declares, in the
 * board store, so it is there on every board of the window until the next copy; Paste style
 * (Ctrl+Alt+V) sets it on the selected blocks as one `board.style.paste`, each block taking only
 * the fields its kind takes, and names the fields that went nowhere in a quiet notice. It is
 * separate from the block clipboard, which copies blocks. Lines copy and paste a style too
 * (#1901, `lineStyleClipboard.ts`): the first selected line's color, width, pattern, caps, shape
 * and jumps are kept as the kind `connector`, and paste on the selected lines as one
 * `board.connector.style`; a block's style does not paste on lines, nor a line's on blocks, and
 * the notice says so.
 *
 * ```mermaid
 * flowchart LR
 *   COPY["Copy style"] -->|"copiedStyle"| KEPT["Board store: styleClipboard"]
 *   KEPT --> PASTE["Paste style"] -->|"board.style.paste"| CHANGE["One change"]
 *   PASTE -->|"fields no block took"| NOTICE["Not pasted: …"]
 * ```
 */
import { type BoardMessage, failure } from "./boardMessage.ts";
import { CONNECTOR_KIND, type CopiedStyle, copiedStyle, pastePatch } from "@notorious/commands";
import type { SceneBlock, SceneConnector } from "@notorious/canvas";
import { connectorMenu, type SelectionMenu } from "./blocks/selectionMenu.ts";
import { translate } from "./language.ts";
import { copiedLineStyle, pastedLineStyle } from "./lineStyleClipboard.ts";
import { lockedSkipped } from "./lockSelection.ts";
import { useBoardStore } from "./store/boardStore.ts";

/**
 * A style as Copy style keeps it: the kind it came from and the style that kind shows.
 */
export interface KeptStyle {
  readonly kind: string;
  readonly style: CopiedStyle;
}

/**
 * What copying and pasting a style reach: the selection, the blocks, who else holds one, running
 * an edit, and telling the person, as a message or a quiet notice.
 */
export interface StyleClipboardHost {
  readonly selection: readonly string[];
  block(id: string): SceneBlock | undefined;
  lockedBy(id: string): string | undefined;
  /**
   * Runs `board.style.paste` with these ids and this style, as one change.
   */
  paste(ids: readonly string[], style: CopiedStyle): void;
  /**
   * The selected lines' ids (#1901); none on a host with no lines.
   */
  readonly connectorSelection?: readonly string[];
  /**
   * The line `id` as the board draws it, or undefined.
   */
  connector?(id: string): SceneConnector | undefined;
  /**
   * Runs `board.connector.style` with these ids and this patch, as one change (#1901).
   */
  pasteLines?(ids: readonly string[], patch: CopiedStyle): void;
  say(message: BoardMessage): void;
  notify(message: string): void;
}

/**
 * What Paste style says before anything is copied.
 */
export const COPY_FIRST = "Copy a style first";

/**
 * The words each style field is named by in the notice.
 */
const FIELD_WORDS: Readonly<Record<string, string>> = Object.freeze({
  fill: "fill",
  fillOpacity: "fill opacity",
  border: "border",
  borderOpacity: "border opacity",
  borderStyle: "border style",
  borderWidth: "border width",
  cornerRadius: "corners",
  textColor: "text color",
  textOpacity: "text opacity",
  fontFamily: "font",
  fontSize: "font size",
  textAlign: "alignment",
  verticalAlign: "vertical alignment",
  shape: "shape",
  widthMode: "width",
});

/**
 * Keeps the style of the first selected block; false, changing nothing, with nothing selected.
 */
export function copyStyle(host: StyleClipboardHost): boolean {
  const first = host.selection[0];
  // With no block selected, the first selected line's style is kept (#1901).
  if (first === undefined) return copyLineStyle(host);
  const block = host.block(first);
  if (block === undefined) return false;
  useBoardStore.getState().keepStyle({
    kind: block.kind,
    style: copiedStyle(block.kind, block.style),
  });
  return true;
}

/**
 * Keeps the style of the first selected line (#1901); false, changing nothing, with none selected.
 */
function copyLineStyle(host: StyleClipboardHost): boolean {
  const [first] = host.connectorSelection ?? [];
  const line = first === undefined ? undefined : host.connector?.(first);
  if (line === undefined) return false;
  useBoardStore.getState().keepStyle({
    kind: CONNECTOR_KIND,
    style: copiedLineStyle(line.style),
  });
  return true;
}

/**
 * The right-click menu of the selected lines, with Paste style offered once a style is copied
 * (#1901).
 */
export function linesMenu(connectors: readonly SceneConnector[]): SelectionMenu {
  return connectorMenu(connectors, {
    styleCopied: useBoardStore.getState().styleClipboard !== null,
  });
}

/**
 * The selected blocks a paste may change, those the board would refuse left out: locked in place
 * or held by someone else.
 */
function pasteTargets(host: StyleClipboardHost): readonly SceneBlock[] {
  return host.selection.flatMap((id) => {
    const block = host.block(id);
    return block === undefined || block.locked ||
        host.lockedBy(id) !== undefined
      ? []
      : [block];
  });
}

/**
 * Sets a kept line style on the selected lines that are not locked, as one `board.connector.style`
 * (#1901); false, saying why, when no line is selected or every selected line is locked.
 */
function pasteToLines(host: StyleClipboardHost, kept: KeptStyle): boolean {
  const selected = host.connectorSelection ?? [];
  if (selected.length === 0) {
    if (host.selection.length > 0) host.notify(translate("styleClipboard.notForBlocks"));
    return false;
  }
  const free = selected.filter((id) => host.connector?.(id)?.locked !== true);
  if (free.length === 0) {
    host.say(failure(lockedSkipped()));
    return false;
  }
  host.pasteLines?.(free, pastedLineStyle(kept.style));
  if (free.length < selected.length) host.notify(lockedSkipped());
  return true;
}

/**
 * The fields no target block took, in the order they were copied, as words.
 */
export function notPasted(
  kept: KeptStyle,
  blocks: readonly Pick<SceneBlock, "kind">[],
): string[] {
  const taken = new Set<string>();
  for (const block of blocks) {
    for (const field of Object.keys(pastePatch(block.kind, kept.style).patch)) {
      taken.add(field);
    }
  }
  return Object.keys(kept.style).filter((field) => !taken.has(field))
    .map((field) => FIELD_WORDS[field] ?? field);
}

/**
 * Sets the kept style on the selected blocks as one change; false, saying why, when nothing is
 * copied, nothing is selected or every selected block is locked.
 */
export function pasteStyle(host: StyleClipboardHost): boolean {
  const kept = useBoardStore.getState().styleClipboard;
  if (host.selection.length === 0 && (host.connectorSelection?.length ?? 0) === 0) return false;
  if (kept === null) {
    host.notify(COPY_FIRST);
    return false;
  }
  return pasteKept(host, kept);
}

/**
 * Sets `kept` on the selected blocks as one change, as Paste style and Apply preset (#223) do;
 * false, saying why, when nothing is selected or every selected block is locked. The fields no
 * block took are named in a quiet notice.
 */
export function pasteKept(host: StyleClipboardHost, kept: KeptStyle): boolean {
  const lines = host.connectorSelection ?? [];
  if (kept.kind === CONNECTOR_KIND) return pasteToLines(host, kept);
  if (host.selection.length === 0) {
    // Only lines are selected: a block's style has nowhere to go (#1901).
    if (lines.length > 0) host.notify(translate("styleClipboard.notForLines"));
    return false;
  }
  const targets = pasteTargets(host);
  if (targets.length === 0) {
    host.say(failure(lockedSkipped()));
    return false;
  }
  host.paste(targets.map((block) => block.id), kept.style);
  const left = notPasted(kept, targets);
  if (targets.length < host.selection.length) host.notify(lockedSkipped());
  else if (left.length > 0) {
    host.notify(translate("styleClipboard.notPasted", { fields: left.join(", ") }));
  }
  return true;
}
