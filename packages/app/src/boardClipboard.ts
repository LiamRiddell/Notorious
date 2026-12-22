/**
 * @module
 * Copy, cut and paste on the board (#126, ADR-0069), shared by the board controller and the story
 * harness. Ctrl+C, Ctrl+X and Ctrl+V are the browser's own keys: the dispatcher leaves them to the
 * page, and the browser's `copy`, `cut` and `paste` events, which this listens to, carry the
 * system clipboard with no permission asked. The menu's Copy and Cut ask the browser for the same
 * event; its Paste reads the clipboard through the browser's asynchronous clipboard, which may
 * ask, and says so when it is refused.
 *
 * - **Copy** makes the fragment of the selection from the board as the page holds it (the core
 *   would make the same one, ADR-0060) and writes it in its three formats.
 * - **Cut** copies, then removes what was copied as Delete does, as one change: a frame with what
 *   it holds (#142). Blocks locked in place are copied but stay where they are, a locked block
 *   inside a cut frame too, and the status line says so; someone else's hold refuses the whole
 *   removal, by name, and the copy stays on the clipboard.
 * - **Paste** of a copy of blocks runs `board.blocks.paste` centered on the pointer over the board,
 *   else the middle of the view, each paste without moving the pointer 24 units further; into the
 *   one frame selected, at the copy's offset from its own frame's corner (the reference
 *   whiteboard's rule), or into the innermost frame under the point. The pasted blocks are selected
 *   and shown.
 * - **Paste in place** (Ctrl+Shift+V, #129) pastes where the blocks were copied, on this board or
 *   another: into the one frame selected when the copy's middle is inside it, else the frame
 *   under its middle. The browser's paste event for Ctrl+Shift+V carries plain text only, so the
 *   dispatcher names the key first and the copy is read through the asynchronous clipboard when
 *   the event lacks it.
 * - **Paste from another app** (#193, ADR-0095): with no copy of blocks on the clipboard, a lone
 *   http or https address, else the HTML, else the plain text runs `board.clipboard.paste`, one
 *   note at the pointer (or in the one frame selected), selected and shown. Ctrl+Shift+V pastes
 *   the plain text as it is. A paste of text onto the one empty sticky selected (a sticky just
 *   placed) goes into its edit instead, as typing does (#3921, `pasteIntoBlock.ts`).
 * - Nothing happens while an edit is open, a text field, a menu or a dialog has the keyboard, or a
 *   gesture is under way: the clipboard is theirs.
 *
 * ```mermaid
 * flowchart LR
 *   KEYS["Ctrl+C, X, V, Shift+V"] -->|"left to the browser"| EVENTS["copy, cut, paste events"]
 *   MENU["Copy, Cut rows"] -->|"execCommand"| EVENTS
 *   EVENTS --> CLIPBOARD["BoardClipboard"]
 *   CLIPBOARD -->|"copy, cut"| WRITE["fragment, HTML, Markdown"]
 *   CLIPBOARD -->|"cut"| REMOVE["board.block.remove, one change"]
 *   CLIPBOARD -->|"paste"| PASTE["board.blocks.paste"] --> SHOW["Select and show"]
 *   CLIPBOARD -->|"paste in place"| READ["the event's copy, else the asynchronous read"]
 *   READ --> PASTE
 *   CLIPBOARD -->|"text from another app"| NOTE["board.clipboard.paste"] --> SHOW
 * ```
 */
import { type BoardMessage, failure } from "./boardMessage.ts";
import type { HeldSource } from "./linkCardExportPictures.ts";
import { paintCopiedImage } from "./copiedImage.ts";
import { centerOf, containsPoint } from "@notorious/common";
import type { BoardBackgroundName } from "@notorious/protocol";
import { replaceWithMindMap } from "./mindMapPaste.ts";
import { offerForText } from "./pasteOffers.ts";
import type { PastedClipboard } from "./editing/pendingKeys.ts";
import { pasteIntoWaitingBlock } from "./pasteIntoBlock.ts";
import { type ImageTheme, imageTheme } from "./imageTheme.ts";
import {
  clipRectsOf,
  type ConnectorPath,
  type ImageCanvas,
  imageFrameClips,
  type ImageSource,
  placedLabels,
  type Point,
  type SceneBlock,
  type SceneConnector,
  type SceneTheme,
} from "@notorious/canvas";
import {
  cellSlots,
  lineSlots,
  MAX_PASTED_CELLS,
  MAX_PASTED_HTML,
  MAX_PASTED_TEXT,
  type PastedContent,
  type PastedSticky,
  singleUrl,
  TOO_MANY_CELLS,
  TOO_MUCH_TEXT,
} from "@notorious/commands";
import { clipboardTable } from "./clipboardTables.ts";
import { ignoreExpected, NotSupportedError } from "@notorious/validation/errors";
import type { EditAction } from "./editing/editController/editTypes.ts";
import {
  blockDefinition,
  labelsOf,
  MAX_IMAGE_FILE,
  resolveConnectorStyle,
} from "@notorious/model/blocks";
import { type BoardFragment, readFragment } from "@notorious/model/fragment";
import { cutLines, type LinePorts, linesCopy, pasteLines } from "./lineClipboard.ts";
import { sceneFragment } from "./boardFragments.ts";
import { dropFragment } from "./fragmentDrop.ts";
import { externalContent } from "./externalContent.ts";
import { removalPlan, sceneRemovalSource } from "./frameRemoval.ts";
import {
  type ClipboardData,
  clipboardFragment,
  type PastedFile,
  pastedPictures,
  writeFragment,
} from "./clipboardFormats.ts";
export { pastedPictures };
import { type CommandCall, frameAt } from "./edits.ts";
import { translate } from "./language.ts";
import { viewOf } from "./blocks/registry.ts";
import type { PictureFile } from "./pictureAdd.ts";
import { notePictures, type SolvedNote } from "./blocks/note/picture.ts";

/**
 * How far each paste without moving the pointer lands from the one before, in board units.
 */
export const PASTE_STEP = 24;

/**
 * The command a paste runs.
 */
export const PASTE_COMMAND = "board.blocks.paste";

/**
 * The command a paste of text, HTML or an address from another app runs (#193).
 */
export const CLIPBOARD_PASTE_COMMAND = "board.clipboard.paste";

/**
 * The view command whose key, Ctrl+Shift+V, pastes in place (#129).
 */
export const PASTE_IN_PLACE_COMMAND = "app.board.paste_in_place";

/**
 * A paste where the blocks were copied, in place of a point (#129).
 */
export const IN_PLACE = "in place";

/**
 * Where a paste goes: a board point, where the blocks were copied, or (undefined) the pointer.
 */
export type PastePlace = Point | typeof IN_PLACE | undefined;

/**
 * How long after Ctrl+Shift+V its paste event is taken as a paste in place, in milliseconds: the
 * browser makes the event while it handles the key, so this only guards against a key whose
 * event never came.
 */
export const IN_PLACE_WINDOW = 1000;

/**
 * What the page says when a paste in place finds no copy of blocks on the clipboard.
 */
export const NOTHING_IN_PLACE = "Copy blocks first to paste them in place";

/**
 * What the page says when the clipboard cannot be read or written.
 */
export const CLIPBOARD_REFUSED = "Couldn't read the clipboard; press Ctrl V to paste";

/**
 * What the page says when the clipboard cannot be written.
 */
export const CLIPBOARD_UNWRITTEN = "Couldn't write the clipboard";

/**
 * What the page says when Copy as image finds nothing selected (#197).
 */
export const SELECT_TO_COPY_IMAGE = "Select items to copy as image";

/**
 * What the page says once the image of the selection is on the clipboard.
 */
export const COPIED_AS_IMAGE = "Copied as image";

/**
 * What the page says when the image was scaled down to keep within MAX_IMAGE_SIDE.
 */
export const IMAGE_SCALED_DOWN = "Copied as image, scaled down to fit 8,192 px";

/**
 * What the page says when the image could not be made or the clipboard refused it.
 */
export const IMAGE_UNWRITTEN = "Couldn't copy the image";

/**
 * What the page says while a large selection is painted.
 */
export const COPYING_IMAGE = "Copying as image";

/**
 * The most blocks an image is painted from before the page says it is copying.
 */
export const LARGE_IMAGE_BLOCKS = 1_000;

/**
 * What the page says when a cut copied blocks locked in place and left them on the board.
 */
export const CUT_LOCKED_KEPT = "Locked items were copied but not removed";

/**
 * What the clipboard needs from the board on screen.
 */
export interface ClipboardPorts extends LinePorts {
  /**
   * The board's id, which a copy names as where it came from.
   */
  selection(): readonly string[];
  blocks(): readonly SceneBlock[];
  connectors(): readonly SceneConnector[];
  /**
   * The board point under the pointer when it is over the board, or null.
   */
  pointer(): Point | null;
  /**
   * The board point in the middle of the view.
   */
  center(): Point;
  /**
   * Whether the clipboard is the board's now: no edit open and no gesture under way.
   */
  ready(): boolean;
  /**
   * Runs command calls as one change and answers the top-level blocks it added, or null when it
   * was refused (the refusal is shown by the port).
   */
  run(calls: readonly CommandCall[]): Promise<readonly string[] | null>;
  /**
   * Leaves the selection before blocks are removed.
   */
  select(ids: readonly string[]): void;
  /**
   * Selects blocks just made and moves the view the least that shows them.
   */
  selectAndShow(ids: readonly string[]): void;
  say(message: BoardMessage, action?: EditAction): void;
  /**
   * Offers another way to lay out what was just pasted, for a while (#194): a chip that never
   * blocks. Without it nothing is offered.
   */
  offer?(message: string, action: EditAction): void;
  /**
   * Goes to blocks a pasted link names (#225); without it a pasted link offers nothing.
   */
  goTo?(board: string, blocks: readonly string[]): void;
  /**
   * The tool in use: with the sticky tool, splitting lines into stickies is offered first.
   */
  tool?(): string;
  /**
   * The color and size stickies a paste makes take (#655): the sticky tool's choice. Left out,
   * they are the sticky's own color at S.
   */
  sticky?(): PastedSticky;
  /**
   * Whether a lone video address is pasted as an embed (#182, ADR-0270): true while Link previews
   * is on. Left out, it is a plain link card.
   */
  embedVideos?(): boolean;
  /**
   * What an image of blocks `ids` is painted from (#197): them and what their frames hold at the
   * sizes they are drawn, the connectors between them and the theme; null when the board is not
   * drawn.
   */
  image?(ids: readonly string[]): ImageSource | null;
  /**
   * The source with each link card's kept picture (#1881); the source as it is when left out.
   */
  withPictures?(source: ImageSource): Promise<HeldSource>;
  /**
   * The board's background (#222, ADR-0254), which an image painted in the light or the dark theme
   * is painted on; the theme's own ground when none or left out.
   */
  background?(): BoardBackgroundName | null;
  /**
   * Says something went well (Copied as image), as a notice rather than a refusal.
   */
  notify?(message: string): void;
  /**
   * Waits for the next frame, between the slices of an image's painting.
   */
  nextFrame?(): Promise<void>;
  /**
   * Opens the edit of the one block selected with a paste of text kept for it, when that block is
   * empty, unlocked and takes typed text (a sticky just placed, #3921); false, changing nothing,
   * when it is not. Left out, a paste of text is always a new note.
   */
  pasteIntoSelected?(clipboard: PastedClipboard): boolean;
  /**
   * Adds pasted pictures centered on `at` (#195): each kept in the vault and added as an image,
   * in one change. Without it a pasted picture is left to whatever else reads the paste.
   */
  addPictures?(files: readonly PictureFile[], at: Point): Promise<unknown>;
  /**
   * The off-screen canvas an image is painted in; the page's own when left out.
   */
  canvas?(width: number, height: number): ImageCanvas | null;
}

/**
 * The browser's clipboard, as the menu's rows reach it: the event a copy or cut makes, and the
 * asynchronous read a paste makes.
 */
export interface SystemClipboard {
  /**
   * Asks the browser for a `copy` or `cut` event now; false when it would not make one.
   */
  request(kind: "copy" | "cut"): boolean;
  /**
   * Reads the clipboard's HTML, empty when it holds none, or answers null when the browser
   * refuses.
   */
  readHtml(): Promise<string | null>;
  /**
   * Writes a PNG to the clipboard as `image/png` once it is made; false when the browser
   * refuses, or the PNG could not be made.
   */
  writeImage(png: Promise<Blob>): Promise<boolean>;
  /**
   * Writes a link to the clipboard as `text/plain` and `text/html` (#225); false when the
   * browser refuses.
   */
  writeLink(text: string, html: string): Promise<boolean>;
}

/**
 * The browser's clipboard in a page.
 */
export const BROWSER_CLIPBOARD: SystemClipboard = {
  request: (kind) => {
    try {
      // Deprecated but the only way to make the event from a menu press; WebView2 keeps it.
      return Reflect.apply(Reflect.get(document, "execCommand"), document, [kind]) === true;
    } catch (error) {
      // A page without execCommand (a TypeError), or one that refuses it: the event was not made.
      ignoreExpected(error, TypeError, DOMException);
      return false;
    }
  },
  readHtml: async () => {
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        if (item.types.includes("text/html")) return await (await item.getType("text/html")).text();
      }
      return "";
    } catch (error) {
      // A clipboard the page may not read, or one gone before it answered (a DOMException), or a
      // page with no clipboard to read (a TypeError): nothing read.
      ignoreExpected(error, DOMException, TypeError);
      return null;
    }
  },
  writeImage: async (png) => {
    if (typeof ClipboardItem === "undefined") return false;
    try {
      // The item is made at once, inside the key press that asked, and filled when the PNG is.
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
      return true;
    } catch (error) {
      // The clipboard refused the picture (a DOMException, or a TypeError from a page with no
      // clipboard to write), or the PNG never came (NotSupportedError): nothing written.
      ignoreExpected(error, DOMException, TypeError, NotSupportedError);
      return false;
    }
  },
  writeLink: async (text, html) => {
    if (typeof ClipboardItem === "undefined") return false;
    try {
      const item = new ClipboardItem({
        "text/plain": new Blob([text], { type: "text/plain" }),
        "text/html": new Blob([html], { type: "text/html" }),
      });
      await navigator.clipboard.write([item]);
      return true;
    } catch (error) {
      // The clipboard refused the link (a DOMException, or a TypeError from a page with no
      // clipboard to write): nothing written.
      ignoreExpected(error, DOMException, TypeError);
      return false;
    }
  },
};

/**
 * Copy, cut and paste on one board.
 */
export class BoardClipboard {
  readonly #ports: ClipboardPorts;
  readonly #system: SystemClipboard;
  /**
   * The event a menu row asked the browser for, which this takes whatever has the keyboard.
   */
  #asked: "copy" | "cut" | null = null;
  /**
   * Where the last paste was asked for and how many in a row were asked there.
   */
  #last: { readonly at: Point; count: number } | null = null;
  /**
   * When Ctrl+Shift+V was pressed, so the paste event it makes pastes in place, or null.
   */
  #inPlaceKey: number | null = null;
  readonly #now: () => number;

  constructor(
    ports: ClipboardPorts,
    system: SystemClipboard = BROWSER_CLIPBOARD,
    now: () => number = () => performance.now(),
  ) {
    this.#ports = ports;
    this.#system = system;
    this.#now = now;
  }

  /**
   * Hears a clipboard key the dispatcher left to the browser, before its event: Ctrl+Shift+V
   * makes the next paste event a paste in place, any other clipboard key a plain one.
   */
  keyPressed(command: string): void {
    this.#inPlaceKey = command === PASTE_IN_PLACE_COMMAND ? this.#now() : null;
  }

  /**
   * Whether this paste event came from Ctrl+Shift+V, which it uses up.
   */
  #takeInPlace(): boolean {
    const pressed = this.#inPlaceKey;
    this.#inPlaceKey = null;
    return pressed !== null && this.#now() - pressed <= IN_PLACE_WINDOW;
  }

  /**
   * Whether a `kind` event is one a menu row asked for, which the listener takes even though a
   * menu has the keyboard.
   */
  asked(kind: "copy" | "cut"): boolean {
    return this.#asked === kind;
  }

  /**
   * The fragment of the selection as the page holds the board, or null with nothing selected.
   */
  #selectionFragment(): BoardFragment | null {
    const ports = this.#ports;
    const selection = ports.selection();
    if (selection.length === 0) return linesCopy(ports);
    const made = sceneFragment(ports.blocks(), ports.connectors(), selection, ports.board);
    if (made.ok) return made.fragment;
    ports.say(failure(made.message));
    return null;
  }

  /**
   * Writes the selection to the clipboard; false when there is nothing to copy (the clipboard
   * is then left as it was).
   */
  copy(data: ClipboardData): boolean {
    if (!this.#ports.ready()) return false;
    const fragment = this.#selectionFragment();
    if (fragment === null) return false;
    writeFragment(data, fragment);
    return true;
  }

  /**
   * Writes the selection to the clipboard and removes it as one change, leaving the blocks locked
   * in place (and the copied frames holding them) selected and saying so; false when there is
   * nothing to cut.
   */
  cut(data: ClipboardData): boolean {
    const ports = this.#ports;
    if (!ports.ready()) return false;
    const fragment = this.#selectionFragment();
    if (fragment === null) return false;
    writeFragment(data, fragment);
    const selection = ports.selection();
    if (selection.length === 0) {
      cutLines(ports);
      return true;
    }
    // What Delete would remove goes, as one change: a frame with what it holds, a block locked
    // in place staying where it is and selected (#142).
    const blocks = ports.blocks();
    const locked = new Set(blocks.flatMap((block) => block.locked ? [block.id] : []));
    const free = selection.filter((id) => !locked.has(id));
    const plan = removalPlan(free, sceneRemovalSource(blocks));
    ports.select(selection.filter((id) => !plan.removed.has(id)));
    if (free.length < selection.length || plan.kept > 0) ports.say(failure(CUT_LOCKED_KEPT));
    if (plan.calls.length > 0) void ports.run(plan.calls);
    return true;
  }

  /**
   * Pastes what the clipboard holds when it is a copy of blocks, at `at` or the pointer; false
   * when it holds none, which leaves the paste to whatever else reads it. After Ctrl+Shift+V it
   * pastes in place, reading the copy through the asynchronous clipboard when the event carries
   * plain text only, as the browser's does for that key.
   */
  paste(data: ClipboardData, at?: Point): boolean {
    const inPlace = this.#takeInPlace();
    if (!this.#ports.ready()) return false;
    const value = clipboardFragment(data);
    if (inPlace) {
      // Text from another app is pasted as it is: the plain text the event carries.
      void (value === undefined
        ? this.pasteFromSystem(IN_PLACE, data.getData("text/plain"))
        : this.pasteFragment(value, IN_PLACE));
      return true;
    }
    if (value !== undefined) {
      void this.pasteFragment(value, at);
      return true;
    }
    // A screenshot or a copied picture becomes an image at the pointer (#195).
    const pictures = pastedPictures(data);
    if (pictures.length > 0 && this.#ports.addPictures !== undefined) {
      void this.#pastePictures(pictures, at);
      return true;
    }
    const table = clipboardTable(data.getData("text/plain"), data.getData("text/html"));
    if (table !== null && table.some((row) => row.some((cell) => cell.trim() !== ""))) {
      void this.pasteTable(table, at);
      return true;
    }
    const content = externalContent(data);
    if (content === null) return false;
    // A sticky just placed waits selected for its text: a paste of text goes into it (#3921).
    const clipboard = { plain: data.getData("text/plain"), html: data.getData("text/html") };
    if (pasteIntoWaitingBlock(this.#ports.pasteIntoSelected?.bind(this.#ports), clipboard)) {
      return true;
    }
    void this.pasteContent(content, at);
    return true;
  }

  /**
   * Reads pasted pictures and adds them at `at`, the pointer, or the middle of the view.
   */
  async #pastePictures(files: readonly PastedFile[], at?: Point): Promise<void> {
    const read = await Promise.all(files.map(async (file) => ({
      name: file.name === "" ? translate("pic.pasted") : file.name,
      bytes: new Uint8Array(await file.slice(0, MAX_IMAGE_FILE + 1).arrayBuffer()),
    })));
    const point = at ?? this.#ports.pointer() ?? this.#ports.center();
    await this.#ports.addPictures?.(read, point);
  }

  /**
   * Pastes spreadsheet cells as a grid of stickies (#194), or, past the limits, says so and
   * offers to paste them as text.
   */
  async pasteTable(table: readonly (readonly string[])[], at?: Point): Promise<void> {
    try {
      cellSlots(table);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const asText = {
        label: translate("boardClipboard.pasteAsText"),
        run: () => void this.pasteContent({ table, as: "text" }, at),
      };
      const refused = message === TOO_MANY_CELLS;
      const shown = refused
        ? translate("boardClipboard.tooManyCells", { limit: MAX_PASTED_CELLS })
        : message;
      this.#ports.say(failure(shown), refused ? asText : undefined);
      return;
    }
    await this.pasteContent({ table }, at);
  }

  /**
   * Adds one sticky for each non-empty line of `text` (#655, the sticky tool's Bulk mode) with
   * `board.clipboard.paste`, in the sticky tool's color and size, centered on the middle of the view or
   * in the one frame selected, as one change, and selects them. Text of nothing but space adds
   * nothing; past 5,000 lines or a million characters it adds nothing and says why.
   */
  async bulkStickies(text: string): Promise<void> {
    try {
      if (lineSlots(text).slots.length === 0) return;
    } catch (error) {
      this.#ports.say(failure(error instanceof Error ? error.message : String(error)));
      return;
    }
    const placement = this.#notePlacement(this.#ports.center());
    const created = await this.#ports.run([
      {
        command: CLIPBOARD_PASTE_COMMAND,
        input: { text, as: "lines", ...this.#stickyFor({ text, as: "lines" }), ...placement },
      },
    ]);
    if (created !== null && created.length > 0) this.#ports.selectAndShow(created);
  }

  /**
   * Pastes what another app put on the clipboard as one note with `board.clipboard.paste`,
   * centered on `at`, the pointer or the view's middle as a copy of blocks is, or in the one
   * frame selected; the note is selected and shown. Too much text is said here, unsent.
   */
  async pasteContent(content: PasteContent, at?: Point): Promise<void> {
    if (tooMuch(content)) {
      this.#ports.say(failure(TOO_MUCH_TEXT));
      return;
    }
    const placement = this.#notePlacement(at);
    const created = await this.#ports.run([
      {
        command: CLIPBOARD_PASTE_COMMAND,
        input: {
          ...content,
          ...this.#stickyFor(content),
          ...this.#embedFor(content),
          ...placement,
        },
      },
    ]);
    if (created === null || created.length === 0) return;
    this.#ports.selectAndShow(created);
    this.#offerAnother(content, placement, created);
  }

  /**
   * Offers the other way to lay out a paste just made (#194): cells as stickies offer Paste as
   * text, lines pasted as one note offer to split them into stickies, first when the sticky tool
   * is in use. Choosing it replaces what was pasted as one change, so undo brings it back.
   */
  #offerAnother(content: PasteContent, placement: NotePlacement, created: readonly string[]): void {
    const offer = this.#ports.offer;
    if (offer === undefined) return;
    if ("table" in content && content.as === undefined && created.length > 1) {
      offer.call(
        this.#ports,
        translate("boardClipboard.pastedStickies", { count: created.length }),
        {
          label: translate("boardClipboard.pasteAsText"),
          run: () => void this.#replace(created, { table: content.table, as: "text" }, placement),
        },
      );
      return;
    }
    // A pasted block link (#225) and Mermaid made a diagram (#1905) each offer a way on.
    const again = (text: PasteContent) => void this.#replace(created, text, placement);
    const asMap = (text: string) => void replaceWithMindMap(this.#ports, created, text, placement);
    if (offerForText(this.#ports, content, again, asMap)) return;
    if (!("text" in content) || "as" in content || content.asIs === true) return;
    const lines = content.text.split(/\r?\n/).filter((line) => line.trim() !== "").length;
    if (lines < 2 || singleUrl(content.text) !== null) return;
    // With the tool of the kind lines split into, splitting is what the person is after.
    const label = viewOf(this.#ports.tool?.())?.tool?.pasted !== undefined
      ? translate("boardClipboard.makeStickies", { count: lines })
      : translate("boardClipboard.splitIntoStickies");
    offer.call(this.#ports, translate("boardClipboard.pastedAsOneNote"), {
      label,
      run: () => void this.#replace(created, { text: content.text, as: "lines" }, placement),
    });
  }

  /**
   * `embed` for a paste of an address or of text, when Link previews is on (#182, ADR-0270): the
   * command makes a lone video address an embed and every other paste what it was. Nothing for
   * cells and lines, which are never an address.
   */
  #embedFor(content: PasteContent): { readonly embed?: true } {
    const address = "url" in content || ("text" in content && !("as" in content));
    return address && this.#ports.embedVideos?.() === true ? { embed: true } : {};
  }

  /**
   * The sticky tool's color and size for a paste that makes stickies (cells, or lines as
   * stickies, #655), or nothing for one that makes a note or with no choice to give.
   */
  #stickyFor(content: PasteContent): { readonly sticky?: PastedSticky } {
    const grid = "table" in content
      ? content.as !== "text"
      : "as" in content && content.as === "lines";
    const sticky = grid ? this.#ports.sticky?.() : undefined;
    return sticky === undefined ? {} : { sticky };
  }

  /**
   * Replaces blocks just pasted with the same content laid out another way, as one change; past
   * the limits, says so and changes nothing.
   */
  async #replace(
    pasted: readonly string[],
    content: PasteContent,
    placement: NotePlacement,
  ): Promise<void> {
    try {
      if ("table" in content && content.as !== "text") cellSlots(content.table);
      if ("text" in content && "as" in content && content.as === "lines") lineSlots(content.text);
    } catch (error) {
      this.#ports.say(failure(error instanceof Error ? error.message : String(error)));
      return;
    }
    const removals = pasted.map((id) => ({ command: "board.block.remove", input: { id } }));
    const created = await this.#ports.run([
      ...removals,
      {
        command: CLIPBOARD_PASTE_COMMAND,
        input: { ...content, ...this.#stickyFor(content), ...placement },
      },
    ]);
    if (created !== null && created.length > 0) this.#ports.selectAndShow(created);
  }

  /**
   * Copies a PNG of the selection, what its frames hold included, to the clipboard (#197): with
   * nothing selected, says to select items first; for a large selection, says it is copying
   * first; then that it copied, or that the image was scaled down to fit, or that it could not.
   * The clipboard is asked at once, inside the key press, and filled when the PNG is made. The
   * image is painted in the theme on screen, or in the light or the dark one asked for (#130).
   */
  copyImage(theme: ImageTheme = "current"): Promise<void> {
    const ports = this.#ports;
    if (!ports.ready()) return Promise.resolve();
    const selection = ports.selection();
    const shown = selection.length === 0 ? null : ports.image?.(selection) ?? null;
    const source = shown === null
      ? null
      : { ...shown, theme: imageTheme(theme, shown.theme, ports.background?.() ?? null) };
    if (source === null || source.blocks.length === 0) {
      ports.say(failure(SELECT_TO_COPY_IMAGE));
      return Promise.resolve();
    }
    if (source.blocks.length > LARGE_IMAGE_BLOCKS) ports.notify?.(COPYING_IMAGE);
    const made = paintCopiedImage(ports, source);
    const png = made.then((result) =>
      result?.png ??
        Promise.reject(new NotSupportedError({ message: IMAGE_UNWRITTEN, part: "page" }))
    );
    return this.#system.writeImage(png).then(async (written) => {
      const result = await made;
      if (!written || result === null) ports.say(failure(IMAGE_UNWRITTEN));
      else ports.notify?.(result.size.scaledDown ? IMAGE_SCALED_DOWN : COPIED_AS_IMAGE);
    });
  }

  /**
   * Writes a link to the system clipboard as text and an anchor (#225).
   */
  writeLink(text: string, html: string): Promise<boolean> {
    return this.#system.writeLink(text, html);
  }

  /**
   * Asks the browser for a copy or cut event, as the menu's rows do; says so when it will not.
   */
  request(kind: "copy" | "cut"): void {
    this.#asked = kind;
    try {
      if (!this.#system.request(kind)) this.#ports.say(failure(CLIPBOARD_UNWRITTEN));
    } finally {
      this.#asked = null;
    }
  }

  /**
   * Pastes from the clipboard read through the browser, as the menu's Paste and Paste in place
   * do; says so when the browser refuses or holds no copy of blocks.
   */
  async pasteFromSystem(at?: PastePlace, plain = ""): Promise<void> {
    const html = await this.#system.readHtml();
    const value = html === null ? undefined : clipboardFragment({
      getData: (format) => format === "text/html" ? html : "",
      setData: () => {},
    });
    if (value !== undefined) {
      await this.pasteFragment(value, at);
      return;
    }
    const point = at === IN_PLACE ? undefined : at;
    // Ctrl+Shift+V with text from another app pastes it as it is (#193).
    if (plain.trim() !== "") {
      await this.pasteContent({ text: plain, asIs: true }, point);
    } else if (at !== IN_PLACE && html !== null && html.trim() !== "") {
      await this.pasteContent({ html }, point);
    } else {
      this.#ports.say(
        failure(at === IN_PLACE && html !== null ? NOTHING_IN_PLACE : CLIPBOARD_REFUSED),
      );
    }
  }

  /**
   * Pastes a value that may be a fragment: read whole first, so a newer or broken one is said
   * here; then one `board.blocks.paste`, and the pasted blocks selected and shown.
   */
  async pasteFragment(value: unknown, at?: PastePlace): Promise<void> {
    const read = readFragment(value);
    if (!read.ok) {
      this.#ports.say(failure(read.message));
      return;
    }
    const input = at === IN_PLACE
      ? this.#inPlace(read.fragment)
      : this.#placement(read.fragment, at);
    const calls = [{ command: PASTE_COMMAND, input }];
    // A copy of lines alone selects the lines it adds (ADR-0447).
    if (read.fragment.blocks.length === 0) return await pasteLines(this.#ports, calls);
    const created = await this.#ports.run(calls);
    if (created !== null && created.length > 0) this.#ports.selectAndShow(created);
  }

  /**
   * Drops a fragment with its top start at `start` (#3431, fragmentDrop.ts); with no point, pastes
   * it centered on the middle of the view, as a plugin's Place does.
   */
  dropFragment = (value: unknown, start?: Point) =>
    start === undefined
      ? this.pasteFragment(value, this.#ports.center())
      : dropFragment(this.#ports, PASTE_COMMAND, value, start);

  /**
   * Where a paste goes: into the one frame selected at the copy's offset from its frame's corner
   * (or its middle), else centered on the point asked for, the pointer or the view's middle, each
   * paste there 24 units further, into the innermost frame there.
   */
  #placement(fragment: BoardFragment, asked?: Point): Record<string, unknown> {
    const ports = this.#ports;
    // A frame copied and still selected is not pasted into itself: the paste goes by the pointer.
    const frame = this.#selectedFrame();
    const copied = frame !== undefined && fragment.blocks.some((block) => block.id === frame.id);
    if (frame !== undefined && !copied) {
      const bounds = fragment.origin.bounds;
      const origin = fragment.origin.frame;
      const middle = origin === null || origin === undefined
        ? { x: frame.x + frame.w / 2, y: frame.y + frame.h / 2 }
        : {
          x: frame.x + bounds.x - origin.x + bounds.w / 2,
          y: frame.y + bounds.y - origin.y + bounds.h / 2,
        };
      return { fragment, at: middle, parent: frame.id };
    }
    const at = this.#stepped(asked);
    const parent = frameAt(ports.blocks(), at);
    return { fragment, at, ...(parent === null ? {} : { parent }) };
  }

  /**
   * Where a note pasted from another app goes: the middle of the one frame selected, in it; else
   * centered on the point asked for, the pointer or the view's middle, each paste there 24 units
   * further, into the innermost frame there.
   */
  #notePlacement(asked?: Point): NotePlacement {
    const frame = this.#selectedFrame();
    if (frame !== undefined) {
      return { at: { x: frame.x + frame.w / 2, y: frame.y + frame.h / 2 }, parent: frame.id };
    }
    const at = this.#stepped(asked);
    return { at, parent: frameAt(this.#ports.blocks(), at) };
  }

  /**
   * The point a paste is centered on: the point asked for, the pointer or the view's middle, 24
   * units further for each paste there without moving.
   */
  #stepped(asked?: Point): Point {
    const base = asked ?? this.#ports.pointer() ?? this.#ports.center();
    const again = this.#last !== null && this.#last.at.x === base.x && this.#last.at.y === base.y;
    this.#last = again && this.#last !== null
      ? { at: base, count: this.#last.count + 1 }
      : { at: base, count: 0 };
    const step = this.#last.count * PASTE_STEP;
    return { x: base.x + step, y: base.y + step };
  }

  /**
   * Where a paste in place goes: where the blocks were copied, with no `at`; into the one frame
   * selected when the copy's middle is inside it, else the innermost frame under its middle that
   * is not itself in the copy, else the board.
   */
  #inPlace(fragment: BoardFragment): Record<string, unknown> {
    const bounds = fragment.origin.bounds;
    const middle = centerOf(bounds);
    const copied = new Set(fragment.blocks.map((block) => block.id));
    const frame = this.#selectedFrame();
    if (frame !== undefined && !copied.has(frame.id) && containsPoint(frame, middle)) {
      return { fragment, parent: frame.id };
    }
    const others = this.#ports.blocks().filter((block) => !copied.has(block.id));
    return { fragment, parent: frameAt(others, middle) };
  }

  /**
   * The one block selected, when it is a frame.
   */
  #selectedFrame(): SceneBlock | undefined {
    const selection = this.#ports.selection();
    const [only] = selection;
    if (only === undefined || selection.length !== 1) return undefined;
    const block = this.#ports.blocks().find((candidate) => candidate.id === only);
    return block !== undefined && blockDefinition(block.kind)?.canContain === true
      ? block
      : undefined;
  }
}

/**
 * What a paste from another app sends besides its place: text, HTML, an address or cells, and
 * how to lay them out.
 */
export type PasteContent =
  | PastedContent
  | { readonly table: readonly (readonly string[])[]; readonly as?: "stickies" | "text" }
  | { readonly text: string; readonly as: "lines" | "diagram" };

/**
 * Where a paste from another app goes: the point it is centered on, and its frame.
 */
interface NotePlacement {
  readonly at: Point;
  readonly parent: string | null;
}

/**
 * Whether a paste holds more than the command reads, which is said here, unsent: ten megabytes
 * of HTML, two million characters of text, or cells holding more than that together.
 */
function tooMuch(content: PasteContent): boolean {
  if ("html" in content) return content.html.length > MAX_PASTED_HTML;
  if ("url" in content) return content.url.length > 2 * MAX_PASTED_TEXT;
  if ("text" in content) return content.text.length > 2 * MAX_PASTED_TEXT;
  let total = 0;
  for (const row of content.table) for (const cell of row) total += cell.length;
  return total > 2 * MAX_PASTED_TEXT;
}

/**
 * What an image of blocks `ids` is painted from (#197): them and what their frames hold, at the
 * sizes `drawn` gives (the blocks a frame hides are not among them), and the paths of the
 * connectors with both ends among them. With `solved`, each note is painted as its card draws it,
 * with its results and its Total (#1227).
 */
export function imageSourceOf(
  ids: readonly string[],
  board: {
    readonly drawn: readonly SceneBlock[];
    readonly connectors: readonly SceneConnector[];
    readonly paths: { get(id: string): ConnectorPath | undefined };
    readonly theme: SceneTheme;
    readonly solved?: (id: string) => SolvedNote;
  },
): ImageSource {
  const taken = new Set(ids);
  // What the frames hold, at any depth: a child's parent taken takes it, until nothing changes.
  for (let grew = true; grew;) {
    grew = false;
    for (const block of board.drawn) {
      if (block.parent !== null && taken.has(block.parent) && !taken.has(block.id)) {
        taken.add(block.id);
        grew = true;
      }
    }
  }
  const blocks = board.drawn.filter((block) => taken.has(block.id));
  const lines = board.connectors.flatMap((connector) => {
    const ends = [connector.from, connector.to];
    const inside = ends.every((end) => typeof end === "string" && taken.has(end));
    const path = inside ? board.paths.get(connector.id) : undefined;
    return path === undefined ? [] : [{ connector, path }];
  });
  // Each line is painted in its own style (ADR-0100), with its labels over it (#67).
  // A line with an end in a frame that clips, among these blocks, is cut to it (#1102).
  const frameClip = imageFrameClips(blocks);
  const paths = lines.map(({ connector, path }) => {
    const clip = clipRectsOf([connector.from, connector.to], frameClip);
    return {
      path,
      style: resolveConnectorStyle(connector.style),
      ...(clip === null ? {} : { clip }),
    };
  });
  const labels = lines.flatMap(({ connector, path }, at) => {
    const clip = paths[at]?.clip;
    return placedLabels(connector.id, path, labelsOf(connector)).filter((label) =>
      clip === undefined || clip.some((rect) => shownAt(label, rect))
    );
  });
  const solved = board.solved;
  const notes = solved === undefined ? {} : { notes: notePictures(solved) };
  return {
    blocks,
    paths,
    ...(labels.length === 0 ? {} : { labels }),
    theme: board.theme,
    ...notes,
  };
}

/**
 * Whether a label's place lies inside a rectangle, edges included: a label a clipping frame cuts
 * away is left out of a picture (#1102).
 */
function shownAt(
  label: { readonly x: number; readonly y: number },
  rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
): boolean {
  return label.x >= rect.x && label.x <= rect.x + rect.w && label.y >= rect.y &&
    label.y <= rect.y + rect.h;
}
