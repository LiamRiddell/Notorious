/// <reference lib="dom" />
/**
 * @module
 * The board's chrome in the harness, wired as the app's board controller and board screen wire
 * it: the context toolbar's presenter over the scene (the app's own `ContextToolbarPresenter`
 * and `sceneToolbarHost`), the chrome's insets, and the one open menu, opened by a right-click,
 * the toolbar's More or Shift F10 with the rows the app builds. The scene's selection rectangle,
 * gestures, camera and tool reach the presenter exactly as in the app, so a story that shows the
 * toolbar checks the path people use.
 */
import {
  type BoardScene,
  type Camera,
  type Point,
  type Rect,
  type SceneGesture,
  screenToBoard,
  type Tool,
} from "@notorious/canvas";
import { CanvasInsets } from "../../packages/app/src/canvasInsets.ts";
import { ConnectorOffers } from "../../packages/app/src/connectorOffers.ts";
import {
  ContextToolbarPresenter,
  type ToolbarState,
} from "../../packages/app/src/contextToolbarPresenter.ts";
import type { Menu } from "../../packages/app/src/store/boardStoreTypes.ts";
import type { LineDrop, LineDrops } from "../../packages/app/src/plugins/linesPart.ts";
import { keyboardMenuPoint, sceneToolbarHost } from "../../packages/app/src/toolbarWiring.ts";
import { pageLater, ShiftPeek } from "../../packages/app/src/shiftPeek.ts";
import { keyFocus } from "../../packages/app/src/keyboard/shortcutDispatcher.ts";

/**
 * The menu open in a story, or none; React hears of it through `subscribe`.
 */
export class MenuSlot {
  #menu: Menu | null = null;
  readonly #listeners = new Set<() => void>();

  /**
   * The open menu, or null.
   */
  current = (): Menu | null => this.#menu;

  /**
   * Hears the menu open or close, for `useSyncExternalStore`.
   */
  subscribe = (listener: () => void): () => void => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /**
   * Opens a menu, or closes it with null.
   */
  set(menu: Menu | null): void {
    if (menu === this.#menu) return;
    this.#menu = menu;
    for (const listener of this.#listeners) listener();
  }
}

/**
 * A count that goes up with each change to the story's board, so the Frames panel reads its rows
 * again then (#139), as the board screen's frames revision makes it.
 */
export class Revision {
  #value = 0;
  readonly #listeners = new Set<() => void>();

  /**
   * The count now.
   */
  current = (): number => this.#value;

  /**
   * Hears the count go up, for `useSyncExternalStore`.
   */
  subscribe = (listener: () => void): () => void => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /**
   * Counts one more change.
   */
  bump(): void {
    this.#value++;
    for (const listener of this.#listeners) listener();
  }
}

/**
 * What the chrome reaches on the board once the scene and the edit are made.
 */
export interface ChromeBoard {
  readonly scene: BoardScene;
  /**
   * Selects blocks, as the app's controller does.
   */
  select(ids: readonly string[]): void;
  /**
   * Ends an open edit, as a right-click does in the app.
   */
  leaveEdit(): void;
}

/**
 * The toolbar, the insets and the menu of one mounted harness.
 */
export class HarnessChrome {
  readonly insets = new CanvasInsets();
  readonly presenter: ContextToolbarPresenter;
  readonly menu = new MenuSlot();
  /**
   * Goes up with each patch the story's board takes, for the Frames panel.
   */
  readonly frames = new Revision();
  #board: ChromeBoard | null = null;
  /**
   * The picker a line dropped on the empty board opens (#118), once the harness has made it.
   */
  drops: LineDrops | null = null;
  readonly #element: HTMLElement;
  /**
   * Stops hearing Shift for the toolbar's peek (#101), as the board controller does.
   */
  readonly #stopPeek: () => void;
  /**
   * How many times React drew the context toolbar, counted by the harness's Profiler.
   */
  renders = 0;
  /**
   * How long React spent drawing the context toolbar, all told, in milliseconds, as the Profiler
   * reports it (#94).
   */
  renderMs = 0;

  constructor(element: HTMLElement) {
    this.#element = element;
    this.presenter = new ContextToolbarPresenter(
      sceneToolbarHost(() => this.#board?.scene ?? null, () => element),
      this.insets,
    );
    this.#stopPeek = new ShiftPeek({
      later: pageLater,
      peek: (hidden) => this.presenter.peek(hidden),
      editing: () => keyFocus(document.activeElement) !== "board",
    }).listen(globalThis);
  }

  /**
   * Points the chrome at the board once its scene and edit are made.
   */
  attach(board: ChromeBoard | null): void {
    this.#board = board;
    if (board !== null) this.presenter.resized();
  }

  /**
   * The scene's selection rectangle, for the toolbar.
   */
  selectionFrame(frame: Rect | null): void {
    this.presenter.selectionFrame(frame);
  }

  /**
   * A gesture started or ended: the toolbar hides or comes back, and an open menu closes.
   */
  gesture(kind: SceneGesture | null): void {
    this.presenter.gesture(kind);
    if (kind !== null) this.menu.set(null);
  }

  /**
   * The camera moved: the toolbar hides until it settles, and an open menu closes.
   */
  camera(_camera: Camera): void {
    this.presenter.camera();
    this.menu.set(null);
  }

  /**
   * The tool changed.
   */
  tool(tool: Tool): void {
    this.presenter.tool(tool);
  }

  /**
   * The selection is now `ids`.
   */
  selected(ids: readonly string[]): void {
    this.presenter.selectionChanged(ids);
  }

  /**
   * The selected lines' part of the toolbar (#62), read from the board's scene.
   */
  readonly connectors = new ConnectorOffers({
    connectorSelection: () => this.#board?.scene.connectorSelection ?? [],
    connector: (id) => this.#board?.scene.connector(id),
  });

  /**
   * The line selection changed: the toolbar offers the new one's sections, as the board
   * controller does, and closes a popover opened for the last.
   */
  linesSelected(): void {
    this.connectors.changed();
    const scene = this.#board?.scene;
    if (scene === undefined) return;
    this.presenter.selectionChanged([
      ...scene.selection,
      ...scene.connectorSelection.map((id) => `line ${id}`),
    ]);
  }

  /**
   * A line was dropped on the empty board, released at `screen` on the canvas: its picker opens
   * there, as the board controller opens it (#118).
   */
  dropLine(drop: LineDrop, screen: Point): void {
    this.drops?.dropped(drop, this.#clientPoint(screen));
  }

  /**
   * A right-click at a canvas point on `id`, or on the board: as in the app, it ends an edit,
   * clears the selection on the empty board or selects a block outside it, and opens the menu.
   */
  contextMenu(screen: Point, id: string | undefined, connector?: string): void {
    const board = this.#board;
    if (board === null) return;
    board.leaveEdit();
    const selection = board.scene.selection;
    // A right click on a connector selects it alone and opens its menu, as the app does (#44).
    if (connector !== undefined) {
      if (!board.scene.connectorSelection.includes(connector)) {
        if (selection.length > 0) board.select([]);
        board.scene.setConnectorSelection([connector]);
      }
      this.menu.set({
        at: this.#clientPoint(screen),
        block: connector,
        board: screenToBoard(board.scene.camera, screen),
      });
      return;
    }
    if (id === undefined && selection.length > 0) board.select([]);
    if (id !== undefined && !selection.includes(id)) board.select([id]);
    this.menu.set({
      at: this.#clientPoint(screen),
      block: id,
      board: screenToBoard(board.scene.camera, screen),
    });
  }

  /**
   * Shift F10: the menu at the selection's middle on screen, or the board's at the safe area's.
   */
  openMenuFromKeyboard(): void {
    const board = this.#board;
    if (board === null) return;
    const { at, block } = keyboardMenuPoint(board.scene, this.insets);
    this.menu.set({
      at: this.#clientPoint(at),
      block,
      board: screenToBoard(board.scene.camera, at),
    });
  }

  /**
   * The toolbar now, as the plays read it.
   */
  toolbar(): ToolbarState {
    return this.presenter.state();
  }

  /**
   * A canvas point in the window's pixels.
   */
  #clientPoint(point: Point): Point {
    const box = this.#element.getBoundingClientRect();
    return { x: box.left + point.x, y: box.top + point.y };
  }

  /**
   * The board went: nothing waits.
   */
  close(): void {
    this.#stopPeek();
    this.presenter.close();
    this.menu.set(null);
    this.#board = null;
  }
}
