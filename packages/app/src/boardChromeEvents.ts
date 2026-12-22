/**
 * @module
 * What the board's chrome is told as the board changes: the tool, the camera, the selection, the
 * messages and offers, and each panel's open and close. The board controller calls these; the
 * board screen answers them.
 */
import type { BoardMessage } from "./boardMessage.ts";
import type { Camera, LoadView, Point, SceneGesture, Tool } from "@notorious/canvas";
import type { PastedSticky } from "@notorious/commands";
import type { BoardBackgroundName, Layer } from "@notorious/protocol";
import type { FindView } from "./boardFind.ts";
import type { PreviewView } from "./boardPreview.ts";
import type { Cropping } from "./cropGeometry.ts";
import type { EditAction } from "./editing/editController/editTypes.ts";
import type { FileChoice, FileSource } from "./plugins/boardFiles.ts";
import type { LineDrop } from "./plugins/linesPart.ts";
import type { ExportPicture } from "./store/appStore.ts";
import type { FollowedPeer, HistoryDepth, PresenceEntry } from "./types.ts";

/**
 * What the chrome is told as the board changes.
 */
export interface BoardChromeEvents {
  /**
   * The tool in use changed, and whether it is locked (#175).
   */
  tool(tool: Tool, locked: boolean): void;
  /**
   * The camera moved, with the zoom the scene is heading for: an eased zoom's or a glide's
   * target, else the camera's own zoom once a wheel scroll or a pan has stopped the ease (#1405).
   */
  camera(camera: Camera, zoomTarget: number): void;
  /**
   * The zoom a step or a glide is heading for, which the zoom control shows at once (#157).
   */
  zoomTarget?(zoom: number): void;
  selection(ids: readonly string[]): void;
  /**
   * Opens the right-click menu at a point in the window, for `block` (the selection's) or for
   * the board, opened at `board` on the board.
   */
  menu(at: Point, block: string | undefined, board: Point): void;
  /**
   * A message for the person, with one action when it offers one (Restore, Edit again).
   */
  message(text: BoardMessage, action?: EditAction): void;
  /**
   * Offers another way to lay out a paste just made (#194), as a chip that never blocks; without
   * it the offer is a message.
   */
  offer?(text: string, action: EditAction, seconds?: number): void;
  /**
   * Says something went well (Copied as image), as a notice; without it, as a message.
   */
  notice?(text: string): void;
  peers(peers: readonly PresenceEntry[]): void;
  /**
   * Who the person is on this board, as presence names them (#151): the people bar's own avatar.
   */
  own?(self: FollowedPeer): void;
  /**
   * The color and size stickies a paste makes take (#655): the sticky slot's last choice. Left
   * out, they are the sticky's own color at S.
   */
  sticky?(): PastedSticky;
  /**
   * Whether Link previews is on (#182, ADR-0270), which makes a pasted video address an embed.
   * Left out, it is off.
   */
  linkPreviews?(): boolean;
  /**
   * A gesture started or ended on the canvas: an open menu closes when one starts.
   */
  gesture?(kind: SceneGesture | null): void;
  /**
   * Opens the picker of blocks a line dropped on the empty board can end on, at a point in the
   * window (#118). Without it, a dropped line keeps its free end at once.
   */
  pickForLine?(at: Point, drop: LineDrop): void;
  /**
   * Opens the export dialog for the board; with `picture`, on a PNG of its blocks (#236).
   */
  exportBoard?(picture?: ExportPicture): void;
  /**
   * Opens the system's Open dialog for files to import onto the board, or with `folder` the
   * dialog for a folder an export wrote, each board in it imported (#1663).
   */
  importFiles?(folder?: boolean): void;
  /**
   * Opens the system's Open dialog for pictures to add, centered on `at` or the middle of the view
   * (ADR-0117), or with `replace` for the picture that takes that image's place (ADR-0124).
   */
  openPictures?(at: Point | null, replace?: string): void;
  /**
   * Opens the system's Open dialog for a plugin's board editor (ADR-0400): the files chosen, or
   * none when the person canceled.
   */
  openFiles?(choice: FileChoice): Promise<readonly FileSource[]>;
  /**
   * Opens an image's alt text field under the toolbar (ADR-0124), or with null closes it.
   */
  altText?(block: string | null): void;
  /**
   * Shows crop mode over an image, or with null ends it (ADR-0124).
   */
  crop?(cropping: Cropping | null): void;
  /**
   * How many of the person's own changes can be undone and redone now, as the core said after
   * the last write (#145): the rail's Undo and Redo dim at 0.
   */
  history?(depth: HistoryDepth): void;
  /**
   * The board's background changed, or was first read (#222, ADR-0254): its name, or null for the
   * theme's own ground.
   */
  background?(name: BoardBackgroundName | null): void;
  /**
   * Runs a view command on the screen through the page's command runner: what a menu row or a
   * toolbar control that names one does (ADR-0051).
   */
  command?(name: string, input: unknown): void;
  /**
   * The find bar's view changed (#210), or null when the bar closed.
   */
  find?(view: FindView | null): void;
  /**
   * The board's shape changed (a block added, removed, moved, resized or made another kind),
   * for the parts of the chrome drawn from it (the minimap). A change only to a title or a
   * text, such as typing, does not count.
   */
  changed?(): void;
  /**
   * How far the board's load has come (#160): nothing to show, the blocks loaded out of the total
   * once a load has run past 300 ms, or the reason it failed. Called when the view changes.
   */
  loading?(view: LoadView): void;
  /**
   * The board's cached preview picture while it opens (#160, ADR-0264): where to draw it, or
   * nothing once it is gone. Called when the picture appears, moves with the camera, starts to
   * fade and goes.
   */
  preview?(view: PreviewView | null): void;
  /**
   * The board stopped after failing too often; the chrome offers to reopen it.
   */
  unavailable?(): void;
  /**
   * The core refused to open the board as one made by a newer Notorious: the chrome shows it
   * read-only, saying so (#237).
   */
  newerFormat?(): void;
  /**
   * The board's layers from the bottom up and the person's active layer, by id (#140), when
   * either changed.
   */
  layers?(layers: readonly Layer[], active: string): void;
  /**
   * The board's frames changed: one added, removed, renamed, moved or hidden (#104), for the
   * Frames panel. Called once the board is read, and again for each such change.
   */
  frames?(): void;
}
