/// <reference lib="dom" />
/**
 * @module
 *
 * The menus, links, clipboard, frames and styles the harness gives the board, each wired as the app wires it.
 */
import { messageText } from "../../../packages/app/src/boardMessage.ts";
import type { TableCells } from "../../../packages/plugin-tables/src/tableCells.ts";
import { type BoardScene, type Point } from "@notorious/canvas";
import { BOARD_LINK, FlowGraph, FRAME } from "@notorious/model/blocks";
import { fallbackWhenExpected, NotoriousError } from "@notorious/validation/errors";
import type { PluginId } from "@notorious/plugins";
import type { BoardPart } from "../../../packages/app/src/plugins/pagePlugin.ts";
import { type LinkActions, linkActions } from "../../../packages/app/src/boardLinkActions.ts";
import { frameRows, steppedFrame } from "../../../packages/app/src/framesList.ts";
import { storeRailLayout } from "../../../packages/app/src/railLayoutStore.ts";
import { FRAME_AFTER_GAP } from "../../../packages/app/src/boardController/boardControllerTypes.ts";
import { runBoardAction } from "../../../packages/app/src/boardActions.ts";
import { boardMenu } from "../../../packages/app/src/blocks/boardMenu.ts";
import { visibleRect } from "../../../packages/app/src/startView.ts";
import { KindInstances } from "../../../packages/app/src/blocks/kindInstances.ts";
import { viewsInOrder } from "../../../packages/app/src/blocks/registry.ts";
import {
  connectorMenu,
  type MenuSections,
  type SelectionMenu,
  selectionMenu,
} from "../../../packages/app/src/blocks/selectionMenu.ts";
import type { ActionTarget } from "../../../packages/app/src/blocks/shared/contract.ts";
import type { CanvasInsets } from "../../../packages/app/src/canvasInsets.ts";
import type { EditController } from "../../../packages/app/src/editing/editController/editController.ts";
import { PICK_FIRST } from "../../../packages/app/src/boardPort.ts";
import { type StyleClipboardHost } from "../../../packages/app/src/styleClipboard.ts";
import { HARNESS_PRESET_PORT } from "../fakePresets.ts";
import { type DefaultStyleHost } from "../../../packages/app/src/lastStyles.ts";
import { sharedLayer } from "../../../packages/app/src/boardLayers.ts";
import {
  BoardClipboard,
  BROWSER_CLIPBOARD,
  imageSourceOf,
} from "../../../packages/app/src/boardClipboard.ts";
import { followHref, RecentFollows } from "../../../packages/app/src/blockHrefs.ts";
import {
  type PlaybackWorld,
  playEmbed,
  stopEmbed,
} from "../../../packages/app/src/embedPlayback.ts";
import { copyBlockIds, copyBlockLink, goToBlocks } from "../../../packages/app/src/blockLinks.ts";
import { addBlock, newItemId } from "../../../packages/app/src/edits.ts";
import type {
  BoardPort,
  FindActions,
} from "../../../packages/app/src/pageCommands/pageCommandTypes.ts";
import type { PageCommands } from "../../../packages/app/src/pageCommands/pageCommands.ts";
import { HARNESS_PART_BOARD } from "../pluginPartHost.ts";
import { hopOnBoard, useBoardStore } from "../../../packages/app/src/store/boardStore.ts";
import { bulkSticky } from "../../../packages/app/src/boardPort.ts";
import type { LineDrop } from "../../../packages/app/src/plugins/linesPart.ts";
import type { MenuEntry } from "../../../packages/app/src/overlays.tsx";
import type { FakeBoard } from "../fakeBoard/fakeBoard.ts";
import { FakeVault } from "../fakeVault.ts";
import { HARNESS_PERSON } from "../fakeReactions.ts";
import { layoutKept } from "./harnessEditing.tsx";

/**
 * The right-click menu for the selection now, as the app's controller composes it.
 */
function harnessSelectionMenu(
  scene: BoardScene,
  instances: KindInstances,
): SelectionMenu {
  instances.flush();
  const blocks = scene.selection.flatMap((id) => scene.block(id) ?? []);
  if (blocks.length === 0 && scene.connectorSelection.length > 0) {
    const chosen = new Set(scene.connectorSelection);
    return connectorMenu(
      scene.connectors().filter((line) => chosen.has(line.id)),
    );
  }
  return selectionMenu(instances.menuRows(), blocks, {
    lockedBy: (id) => scene.lockedBy(id),
    covers: instances.covers(),
    arrangeMoves: (to) => scene.arrangeMoves(scene.selection, to),
    connectors: scene.connectorSelection.length,
    layers: useBoardStore.getState().layers,
    selectionLayer: sharedLayer(scene.selection, (id) => scene.layerOf(id)),
    flowsThrough: (id) => new FlowGraph(scene.connectors()).flowsThrough(id),
    leadsOn: (id) => new FlowGraph(scene.connectors()).outgoers(id).some((to) => to !== id),
    self: { kind: "person", name: HARNESS_PERSON },
    styleCopied: useBoardStore.getState().styleClipboard !== null,
    presets: HARNESS_PRESET_PORT.presets(),
  });
}

/**
 * The labels of the right-click menu for the selection now, in order, separators left out,
 * after the dimmed line naming who holds part of it when it has one.
 */
export function selectionMenuLabels(
  scene: BoardScene,
  instances: KindInstances,
): string[] {
  const menu = harnessSelectionMenu(scene, instances);
  const rows = menu.sections.flat().map((row) => row.label);
  return menu.notice === null ? rows : [menu.notice, ...rows];
}

/**
 * The menus over a harness's scene and fake board, as the app's board controller gives them to
 * the board screen: the board's own, the selection's, and running a row through the same
 * `runBoardAction` the app runs it through.
 */
export interface HarnessMenus {
  menuForBoard(at: Point): MenuSections;
  menuForSelection(): SelectionMenu;
  runAction(target: ActionTarget, block: string | undefined): void;
  /**
   * A dropped line's picker rows, and settling the line when the picker closes (#118).
   */
  menuForDrop?(drop: LineDrop): MenuEntry[];
  closeDrop?(drop: LineDrop): void;
  /**
   * Says a short message, as the board's toasts do.
   */
  say?(message: string): void;
}

/**
 * The menus of a harness's scene, running what they do on the fake board.
 */
export function harnessMenus(
  scene: BoardScene,
  fake: FakeBoard,
  instances: KindInstances,
  edits: EditController,
  commands: PageCommands,
): HarnessMenus {
  return {
    menuForBoard: (at) =>
      boardMenu(viewsInOrder(), {
        at,
        blocks: fake.blocks().length,
        locked: scene.lockedCount,
        view: visibleRect(scene.camera, scene.viewport),
      }),
    menuForSelection: () => harnessSelectionMenu(scene, instances),
    say: (message) => fake.say(message),
    runAction: (target, block) =>
      runBoardAction(target, block, {
        selection: scene.selection,
        run: (calls) => void fake.run(calls),
        edit: (id, request) => void edits.enter({ item: "block", id }, request),
        command: (name, input) => commands.run(name, input),
        add: (kind, at) => fake.events().create(kind, at),
      }),
  };
}

/**
 * The find of a harness that gives none: closed, and it stays closed.
 */
export const NO_FIND: FindActions = Object.freeze({
  isOpen: false,
  open: () => {},
  set: () => {},
  replace: () => Promise.resolve(),
  next: () => {},
  previous: () => {},
  selectAll: () => {},
  close: () => false,
});

/**
 * What the harness's port needs beyond the scene and the fake board: its canvas, the menu its
 * chrome holds, and what Shift F10 opens.
 */
export interface HarnessPortParts {
  readonly canvas: () => HTMLElement | null;
  /**
   * Shows a toolbar kept for the keyboard (#101) before the keyboard goes to it.
   */
  readonly summonToolbar?: () => void;
  readonly closeMenu: () => boolean;
  readonly openMenu: () => void;
  /**
   * The find over the story's scene (#210); without it the bar is closed and stays so.
   */
  readonly find?: FindActions;
  /**
   * Hears the board's clipboard once the port has made it, so the harness listens to it.
   */
  readonly clipboard?: (clipboard: BoardClipboard) => void;
  /**
   * The vault the board link cards point into; an empty one when not given.
   */
  readonly vault?: FakeVault;
  /**
   * Runs a view command through the page's command runner, once it is made: what Enter on a
   * board link runs in place of an edit.
   */
  readonly command?: (name: string, input: unknown) => void;
  /**
   * The plugin packages' parts of this board, made by the story with the host it wants (the
   * presence plugin's follower over the story's camera, ADR-0373); made here when left out.
   */
  readonly plugins?: ReadonlyMap<PluginId, BoardPart>;
  /**
   * The board's table cells (#1409), which take the keys pressed while a cell is selected.
   */
  readonly cells?: TableCells;
  // The chrome parts over the canvas, which a fit frames clear of (#1705).
  readonly insets?: CanvasInsets;
}

/**
 * The board link commands over the harness's scene, fake board and fake vault, as the app's
 * `controllerLinks` runs them over the controller: opening a board is said, since a story
 * shows one board.
 */
export function harnessLinks(
  scene: BoardScene,
  fake: FakeBoard,
  vault: FakeVault,
): LinkActions {
  const store = () => useBoardStore.getState();
  return linkActions({
    board: vault.board,
    block: (id) => scene.block(id),
    entries: () => vault.vault.entries,
    removalOf: (document) => vault.removalOf(document),
    addLink: (target, at) => {
      const id = newItemId("b");
      const made = addBlock(
        BOARD_LINK.kind,
        at ?? scene.center(),
        scene.blocks(),
        id,
        "",
        target,
      );
      const added = fake.run(made.calls);
      if (added) fake.select([id]);
      return Promise.resolve(added ? id : null);
    },
    run: (calls) => Promise.resolve(fake.run(calls)),
    vault: (command, input) => {
      const change = vault.command(command, input);
      if (change === null) fake.say(`${command} was refused`);
      return Promise.resolve(change);
    },
    openFromLink: (document) => {
      const name = vault.vault.entries.find((entry) => entry.documentId === document)?.name;
      fake.say(`Opened ${name ?? document}`);
      return name !== undefined;
    },
    reveal: (id) => scene.revealBlocks([id]),
    say: (message) => fake.say(messageText(message)),
    setNaming: (block) => store().setNaming(block),
    openPicker: (pick) => store().openLinkPicker(pick),
  });
}

/**
 * Whether Link previews is on for the stories (#182, ADR-0270): a pasted video address is an embed
 * while it is. A play sets it and puts it back; it starts off, as the setting does.
 */
export const HARNESS_LINK_PREVIEWS = { on: false };

/**
 * The board's clipboard over the harness's scene and fake board, as the board controller makes
 * it: the pointer and the selection from the scene, changes run on the fake board.
 */
export function harnessClipboard(
  scene: BoardScene,
  fake: FakeBoard,
  edits: EditController,
  goTo?: (board: string, blocks: readonly string[]) => void,
): BoardClipboard {
  return new BoardClipboard({
    board: null,
    selection: () => scene.selection,
    blocks: () => fake.blocks(),
    connectors: () => fake.connectors(),
    pointer: () => fake.pointer,
    center: () => scene.center(),
    ready: () => edits.phase === "idle" && !scene.busy,
    // Pasted stickies take the sticky tool's color and size, as the board screen's do (#655).
    sticky: bulkSticky,
    embedVideos: () => HARNESS_LINK_PREVIEWS.on,
    run: (calls) => Promise.resolve(fake.runForCreated(calls)),
    select: (ids) => fake.select(ids),
    selectAndShow: (ids) => {
      fake.select(ids);
      scene.revealBlocks(ids);
    },
    say: (message, action) => fake.say(messageText(message), action),
    // A paste's other layout is said with its action, which a story chooses (#194).
    offer: (message, action) => fake.say(message, action),
    // A pasted block link's Go to block runs the command, as the board screen's does (#225).
    ...(goTo === undefined ? {} : { goTo }),
    tool: () => scene.tool,
    image: (ids) =>
      imageSourceOf(ids, {
        drawn: scene.drawnBlocks(),
        connectors: fake.connectors(),
        paths: scene.imagePaths,
        theme: scene.theme,
      }),
    notify: (message) => fake.say(message),
  }, {
    ...BROWSER_CLIPBOARD,
    // The image is kept on the fake board for the story to read, not put on the system's.
    writeImage: async (png) => {
      try {
        fake.copiedImage = await png;
        return true;
      } catch (error) {
        // A picture the app could not make refuses with its typed error: a copy that failed,
        // which the port answers false.
        return fallbackWhenExpected(error, false, NotoriousError);
      }
    },
    // So is a copied link (#225).
    writeLink: (text, html) => {
      fake.copiedLink = { text, html };
      return Promise.resolve(true);
    },
  });
}

/**
 * The board id of a story with no vault of its own, for its block links (#225).
 */
export const STORY_BOARD = "01JHARNESSBARD000000000000";

/**
 * Copy link and Go to block over the harness's scene and fake board (#225), as the app's port
 * runs them over the controller: another board of the vault is opened by saying so, since a
 * story shows one board.
 */
export function harnessBlockLinks(
  scene: BoardScene,
  fake: FakeBoard,
  clipboard: BoardClipboard,
  vault: FakeVault,
  follows: (board: string, blocks: readonly string[]) => boolean,
): Pick<BoardPort, "copyLink" | "copyId" | "goTo"> {
  const say = (message: string) => fake.say(message);
  // A story with no vault of its own still has a board id for its links.
  const here = vault.board === "" ? STORY_BOARD : vault.board;
  return {
    copyId: () =>
      copyBlockIds({
        selection: scene.selection,
        write: (text, html) => clipboard.writeLink(text, html),
        say,
        notify: say,
      }),
    copyLink: (ids) =>
      copyBlockLink({
        board: here,
        selection: scene.selection,
        block: (id) => scene.block(id),
        write: (text, html) => clipboard.writeLink(text, html),
        say,
        notify: say,
      }, ids),
    goTo: (board, blocks, from) => {
      // As the app's port does: a part may take the link first, as a presentation shows the slide
      // it names (#1253); the parts know this board by the id the part host gives it.
      if (follows(board === here ? HARNESS_PART_BOARD : board, blocks)) return true;
      return goToBlocks(
        {
          board: here,
          has: (id) => scene.block(id) !== undefined,
          show: (ids) => {
            fake.select(ids);
            scene.fit(true);
            scene.flash(ids);
          },
          say,
          openAt: (document) => {
            const name = vault.vault.entries.find((entry) => entry.documentId === document)?.name;
            if (name !== undefined) say(`Opened ${name}`);
            return name !== undefined;
          },
          leaving: () => void hopOnBoard(from ?? null),
        },
        board,
        blocks,
      );
    },
  };
}

/**
 * The Frames panel's frames on the harness's scene (#104): going to a frame selects it and fits
 * the view to it, stepping goes round the frames in the panel's order, and Add frame after adds a
 * frame of the same size and format 80 units to its right, as the board controller does.
 */
export function harnessFrames(
  scene: BoardScene,
  fake: FakeBoard,
): Pick<
  BoardPort,
  | "framesOpen"
  | "setFramesOpen"
  | "setFramesView"
  | "showFrame"
  | "stepFrame"
  | "addFrameAfter"
  | "railLayout"
  | "chromeHidden"
  | "setChromeHidden"
> {
  const store = () => useBoardStore.getState();
  const showFrame = (id: string) => {
    if (scene.block(id)?.kind !== FRAME.kind) return false;
    fake.select([id]);
    scene.fit(true);
    return true;
  };
  return {
    // The rail's layout over the board store, kept in memory for the story (#207).
    railLayout: storeRailLayout({
      getItem: (key) => layoutKept.get(key) ?? null,
      setItem: (key, value) => void layoutKept.set(key, value),
    }),
    get chromeHidden() {
      return store().chromeHidden;
    },
    setChromeHidden: (hidden) => store().setChromeHidden(hidden),
    get framesOpen() {
      return store().framesOpen;
    },
    setFramesOpen: (open) => store().setFramesOpen(open),
    setFramesView: (view) => store().setFramesView(view),
    showFrame,
    stepFrame: (step) => {
      const selected = scene.selection.length === 1 ? scene.selection[0] ?? null : null;
      const next = steppedFrame(frameRows(scene.blocks()), selected, step);
      if (next !== null) showFrame(next);
    },
    addFrameAfter: (id) => {
      const frame = scene.block(id);
      if (frame === undefined || frame.kind !== FRAME.kind) return;
      const { id: made, calls } = addBlock(
        "frame",
        { x: frame.x + frame.w + FRAME_AFTER_GAP, y: frame.y },
        scene.blocks(),
        newItemId("b"),
        "",
        undefined,
        {
          origin: { x: 0, y: 0 },
          width: frame.w,
          height: frame.h,
          ...(frame.preset === undefined ? {} : { preset: frame.preset }),
        },
      );
      if (fake.run(calls)) fake.select([made]);
    },
  };
}

/**
 * What copying and pasting a style reach on the fake board (#127), as the app's controller gives
 * them: the scene's selection and blocks, the fake board's run, and its messages, a notice said
 * as one too.
 */
export function harnessStyleHost(scene: BoardScene, fake: FakeBoard): StyleClipboardHost {
  return {
    selection: [...scene.selection],
    connectorSelection: [...scene.connectorSelection],
    connector: (id) => scene.connector(id),
    pasteLines: (ids, patch) =>
      void fake.run([{ command: "board.connector.style", input: { ids, patch } }]),
    block: (id) => scene.block(id),
    lockedBy: (id) => scene.lockedBy(id),
    paste: (ids, style) => {
      // A pasted style is the person's last style for each kind it reached (#200).
      fake.lastStyles.rememberBlocks(
        ids.flatMap((id) => scene.block(id)?.kind ?? []),
        style,
      );
      void fake.run([{ command: "board.style.paste", input: { ids, style } }]);
    },
    say: (message) => fake.say(messageText(message)),
    notify: (message) => fake.say(message),
  };
}

/**
 * Reset default style and Set as default over the harness's scene and fake board (#200).
 */
export function harnessDefaultsHost(
  scene: BoardScene,
  fake: FakeBoard,
): DefaultStyleHost {
  return {
    selection: [...scene.selection],
    connectorSelection: [...scene.connectorSelection],
    block: (id) => scene.block(id),
    connector: (id) => scene.connector(id),
    memory: fake.lastStyles,
    notify: (message) => fake.say(message),
  };
}

/**
 * Link to and Open link over the harness's scene and fake board (#226), as the app's port runs
 * them: the field opened on the selection, and a followed web link said and kept for the plays,
 * never opened from a story.
 */
export function harnessLinking(
  scene: BoardScene,
  fake: FakeBoard,
  goTo: BoardPort["goTo"],
): Pick<
  BoardPort,
  | "editLink"
  | "followLink"
  | "openAddress"
  | "eyedropper"
  | "playEmbed"
  | "stopEmbed"
> {
  const store = () => useBoardStore.getState();
  // How a link is followed: to its blocks, or opened (kept on the fake board) once asked about.
  const recent = new RecentFollows();
  const follow = (href: string | undefined, from?: string) =>
    followHref({
      goTo: (board, blocks) => goTo(board, blocks, from),
      repeated: (address) => recent.repeats(address, performance.now()),
      trusted: (site) => store().trustedSites.has(site),
      ask: (question) => store().setLinkAsk(question),
      open: (address) => {
        fake.openedLinks.push(address);
        fake.say(`Opening ${address}`);
      },
      say: (message) => fake.say(messageText(message)),
    }, href);
  // The player, over the fake board: the app's own code with the store's playing block.
  const playback: PlaybackWorld = {
    hrefOf: (block) => scene.block(block)?.href,
    online: () => true,
    playing: () => store().playing,
    play: (block) => store().setPlaying(block),
    say: (message) => fake.say(messageText(message)),
  };
  return {
    // The eyedropper on the selection (#220), as the app's port starts it.
    eyedropper: (field) => {
      const ids = [...scene.selection];
      if (ids.length === 0) {
        fake.say(PICK_FIRST);
        return false;
      }
      store().setPicking({ ids, field });
      return true;
    },
    editLink: () => {
      const last = scene.selection.at(-1);
      if (last === undefined) return false;
      store().setLinkEditing({
        ids: [...scene.selection],
        href: scene.block(last)?.href ?? "",
      });
      return true;
    },
    followLink: (block) => follow(scene.block(block)?.href, block),
    openAddress: (href) => follow(href),
    playEmbed: (block) => playEmbed(playback, block),
    stopEmbed: () => stopEmbed(playback),
  };
}
