/// <reference lib="dom" />
/**
 * @module
 * Dropping files, text and links from other apps onto the board (#195, ADR-0117). While files or
 * text are dragged over the board, the frame under the pointer is tinted and an outline shows
 * where they will land. On a drop, at most 50 files are read and each becomes what its bytes say
 * (dropFiles.ts): pictures and notes of text in one grid centered on the drop point, inside that
 * frame, as one change, and a table's cells as stickies; a drop of one web address becomes a link
 * card (#181, ADR-0120), as a pasted one does, and dropped text a note of the text. Anything else is refused by name in the status
 * line while the rest go on. Files dragged over a place a plugin's board editor answers for (a
 * table's row, #1411, ADR-0400) outline that place, and dropped there they are the editor's; while
 * its plugin is off the place takes them, adds nothing and says why (`pluginOffDrop`).
 *
 * The page never lets the webview open what is dropped: a drop anywhere else in the window is
 * stopped, but for text dropped into a field or an editor, which the field takes as it always
 * does.
 */
import { type BoardMessage, failure } from "./boardMessage.ts";
import type { FileDrop, Point } from "@notorious/canvas";
import { droppedAddress, droppedFile, MAX_DROP_FILES } from "./dropFiles.ts";
import { translate } from "./language.ts";
import { type DraggedItem, DropCard, dropCardText, summarizeDrag } from "./dropCard.ts";
import { listenForRailDrops } from "./railDropTarget.ts";
import type { AddedItem, AddPlace } from "./pictureAdd.ts";
import { MAX_IMAGE_FILE } from "@notorious/model/blocks";
import { ignoreExpected } from "@notorious/validation/errors";
import { MAX_OPERATION_TEXT } from "@notorious/protocol";
import type { BoardDropTarget } from "./plugins/boardFiles.ts";
import type { PasteContent } from "./boardClipboard.ts";

/**
 * What the status line says of files dropped on a place whose plugin is turned off: nothing was
 * added, and why.
 */
export function pluginOffDrop(): string {
  return translate("drop.pluginOff");
}

/**
 * What a drop on the board needs: whether the board is ready, the board point under a place in
 * the window, the frame at a point, showing where a drag will land, adding pictures and notes as
 * one change, pasting a table's cells as stickies, pasting a web address as a link card, and the
 * status line.
 */
export interface DropPorts {
  ready(): boolean;
  boardPoint(clientX: number, clientY: number): Point | null;
  frameAt(point: Point): string | null;
  show(drop: FileDrop | null): void;
  add(items: readonly AddedItem[], place: AddPlace): Promise<unknown>;
  pasteTable(rows: readonly string[][], at: Point): Promise<unknown>;
  pasteContent(content: PasteContent, at: Point): Promise<unknown>;
  say(message: BoardMessage): void;
  /**
   * The place under a board point that a plugin's board editor takes dropped files on (a table's
   * row), or null for the board's own drop; a board no plugin edits leaves it out.
   */
  targetAt?(point: Point): BoardDropTarget | null;
}

/**
 * The part of a drag event the board reads.
 */
export interface DragEventLike {
  readonly clientX: number;
  readonly clientY: number;
  readonly target: EventTarget | null;
  readonly relatedTarget?: EventTarget | null;
  readonly dataTransfer: DataTransferLike | null;
  readonly defaultPrevented: boolean;
  preventDefault(): void;
}

/**
 * The part of a `DataTransfer` the board reads, so tests and stories stand in for it.
 */
export interface DataTransferLike {
  readonly types: readonly string[];
  readonly files: ArrayLike<FileLike>;
  /**
   * What the drag carries, each item's kind and type, which a browser tells before the drop; left
   * out by a stand-in.
   */
  readonly items?: ArrayLike<DraggedItem>;
  dropEffect: string;
  getData(format: string): string;
}

/**
 * A dropped file: its name and its bytes, read only as far as the picture limit and a byte.
 */
export interface FileLike {
  readonly name: string;
  slice(start: number, end: number): { arrayBuffer(): Promise<ArrayBuffer> };
}

/**
 * Whether a drag carries what the board takes: files, a link or text.
 */
export function carriesDroppable(transfer: DataTransferLike | null): boolean {
  if (transfer === null) return false;
  return ["Files", "text/uri-list", "text/plain"].some((type) => transfer.types.includes(type));
}

/**
 * Whether a drop's target is a field or an editor, which takes dropped text itself: a text box,
 * or anything the page edits, whichever way it is made editable (a connector label's editor is
 * `contenteditable="plaintext-only"`, #1328), as the board's other typing checks read it.
 */
export function takesText(target: EventTarget | null): boolean {
  const element = elementOf(target);
  if (element === null) return false;
  if (element.closest("input, textarea") !== null) return true;
  return typeof HTMLElement !== "undefined" && element instanceof HTMLElement &&
    element.isContentEditable;
}

/**
 * The element an event is aimed at: the target itself, or the element holding a text node.
 */
function elementOf(target: EventTarget | null): Element | null {
  if (typeof Element === "undefined") return null;
  if (target instanceof Element) return target;
  if (typeof Node !== "undefined" && target instanceof Node) return target.parentElement;
  return null;
}

/**
 * Where a drag over the board will land, or null when it is not over the board: files over a
 * place an editor takes them on are outlined as that place.
 */
function dropAt(event: DragEventLike, ports: DropPorts): FileDrop | null {
  const point = ports.boardPoint(event.clientX, event.clientY);
  if (point === null) return null;
  const files = event.dataTransfer?.types.includes("Files") ?? false;
  const box = files ? ports.targetAt?.(point)?.box ?? null : null;
  return { point, frame: ports.frameAt(point), ...(box === null ? {} : { into: box }) };
}

/**
 * Reads each dropped file, at most MAX_DROP_FILES, as what its bytes say.
 */
async function readFiles(files: readonly FileLike[]) {
  return await Promise.all(
    files.slice(0, MAX_DROP_FILES).map(async (file) => {
      try {
        const bytes = new Uint8Array(await file.slice(0, MAX_IMAGE_FILE + 1).arrayBuffer());
        return droppedFile(file.name, bytes);
      } catch (error) {
        // A folder, or a file gone before it was read: the platform refuses either with a
        // DOMException.
        ignoreExpected(error, DOMException);
        return { kind: "refused" as const, name: file.name, reason: translate("pic.folders") };
      }
    }),
  );
}

/**
 * Adds what a drop of files carries at `place`: pictures and notes as one change, then each
 * table's cells as stickies, saying what was refused.
 */
async function dropFiles(
  files: readonly FileLike[],
  place: AddPlace & { readonly at: Point },
  ports: DropPorts,
): Promise<void> {
  const read = await readFiles(files);
  const items: AddedItem[] = read.flatMap((file): AddedItem[] =>
    file.kind === "picture"
      ? [file.file]
      : file.kind === "text"
      ? [{ name: file.name, note: file.text }]
      : []
  );
  const refused = read.flatMap((file) => file.kind === "refused" ? [file] : []);
  const diagrams = read.flatMap((file) => file.kind === "diagram" ? [file] : []);
  const past = files.slice(MAX_DROP_FILES).map((file) => ({
    name: file.name,
    reason: translate("pic.tooMany", { count: MAX_DROP_FILES }),
  }));
  if (items.length > 0) await ports.add(items, place);
  for (const file of read) {
    if (file.kind === "cells") await ports.pasteTable(file.rows, place.at);
  }
  // A diagram is made from the source as it is, whatever it opens with; with the diagrams plugin
  // off, the command refuses it and the status line says so.
  for (const file of diagrams) {
    await ports.pasteContent({ text: file.source, as: "diagram" }, place.at);
  }
  const all = [...refused, ...past];
  const [first] = all;
  if (first !== undefined) {
    const more = all.length > 1 ? ` (and ${all.length - 1} more)` : "";
    ports.say(failure(`${first.name}: ${first.reason}${more}`));
  }
}

/**
 * Adds what a drop carries at its point: its files, else one web address as a link card, else its
 * text as a note.
 */
export async function handleDrop(
  transfer: DataTransferLike,
  drop: FileDrop,
  ports: DropPorts,
): Promise<void> {
  const place = { at: drop.point, parent: drop.frame };
  const files = Array.from(transfer.files);
  // Files dropped on an editor's place (a table's row) are its own, never added beside it.
  const target = files.length > 0 ? ports.targetAt?.(drop.point) ?? null : null;
  if (target !== null) {
    await target.take(files);
    return;
  }
  if (files.length > 0) return await dropFiles(files, place, ports);
  const address = droppedAddress(transfer.getData("text/uri-list"));
  if (address !== null) {
    await ports.pasteContent({ url: address }, place.at);
    return;
  }
  const text = transfer.getData("text/plain");
  if (text.trim() === "") return;
  await ports.add(
    [{ name: translate("drop.text"), note: wholeCharacters(text, MAX_OPERATION_TEXT) }],
    place,
  );
}

/**
 * At most `most` code units of `text`, never ending on half a character: a cut that would split
 * a character written as two units (an emoji, a rare letter) leaves the whole character off, so
 * the note is not refused for holding a broken one (#808).
 */
export function wholeCharacters(text: string, most: number): string {
  if (text.length <= most) return text;
  const end = Math.max(0, Math.floor(most));
  const last = text.charCodeAt(end - 1);
  // A high surrogate as the last unit kept is the first half of a pair the cut would split.
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? end - 1 : end);
}

/**
 * Listens for drags and drops over the board's `host`, and stops every other drop in `page`, for
 * as long as the board is on screen; answers the function that stops listening.
 */
export function listenToDrops(
  host:
    & Pick<HTMLElement, "addEventListener" | "removeEventListener" | "contains">
    & Partial<Pick<HTMLElement, "getBoundingClientRect">>,
  ports: DropPorts,
  page: Pick<Document, "addEventListener" | "removeEventListener"> = document,
  card: DropCard | null = typeof document === "undefined" ? null : new DropCard(document),
): () => void {
  const over = (event: DragEvent) => {
    if (!carriesDroppable(event.dataTransfer) || !ports.ready()) return;
    event.preventDefault();
    if (event.dataTransfer !== null) event.dataTransfer.dropEffect = "copy";
    ports.show(dropAt(event, ports));
    // Files say what each becomes, over the visible board.
    const area = host.getBoundingClientRect?.();
    const text = dropCardText(summarizeDrag(event.dataTransfer?.items));
    if (card !== null && area !== undefined && text !== null) card.show(area, text);
    else card?.hide();
  };
  const leave = (event: DragEvent) => {
    const into = event.relatedTarget;
    if (!(into instanceof Node) || !host.contains(into)) {
      ports.show(null);
      card?.hide();
    }
  };
  const drop = (event: DragEvent) => {
    ports.show(null);
    card?.hide();
    const transfer = event.dataTransfer;
    if (transfer === null || !carriesDroppable(transfer) || !ports.ready()) return;
    if (takesText(event.target) && transfer.files.length === 0) return;
    event.preventDefault();
    const at = dropAt(event, ports);
    if (at !== null) void handleDrop(transfer, at, ports);
  };
  // Anywhere else in the window, a drop is stopped so the webview never opens it; text dropped
  // into a field is the field's.
  const guard = (event: DragEvent) => {
    if (event.defaultPrevented) return;
    const files = (event.dataTransfer?.files.length ?? 0) > 0 ||
      (event.dataTransfer?.types.includes("Files") ?? false);
    if (!files && takesText(event.target)) return;
    event.preventDefault();
    if (event.dataTransfer !== null) event.dataTransfer.dropEffect = "none";
  };
  // A block dragged from the rail tints the frame it will land in, as files do (#1739).
  const stopRail = listenForRailDrops(page, ports);
  host.addEventListener("dragover", over);
  host.addEventListener("dragleave", leave);
  host.addEventListener("drop", drop);
  page.addEventListener("dragover", guard);
  page.addEventListener("drop", guard);
  return () => {
    host.removeEventListener("dragover", over);
    host.removeEventListener("dragleave", leave);
    host.removeEventListener("drop", drop);
    page.removeEventListener("dragover", guard);
    page.removeEventListener("drop", guard);
    stopRail();
    card?.destroy();
  };
}
