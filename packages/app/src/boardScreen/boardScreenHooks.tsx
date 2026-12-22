/**
 * @module
 *
 * The hooks of the board screen: the controller, the keys, the card actions and the board calls.
 */
import { failure } from "../boardMessage.ts";
import { useEffect, useMemo, useState } from "react";
import type { Bridge } from "../bridge.ts";
import { chooseImport } from "../importFolderInput.ts";
import { BoardController } from "../boardController.ts";
import { BoardInspector, hostBoxOf, pictureScale } from "../boardInspection.ts";
import { boardPort, bulkSticky, followTool } from "../boardPort.ts";
import type { CommandName } from "../blocks/shared/contract.ts";
import { type CardActions } from "../blocks/shared/cardActions.ts";
import { runAppCommand } from "../cardAppCommands.ts";
import type { BoardCall } from "../blocks/shared/notePart.ts";
import { KitCardLayer } from "../kitCards/kitCardLayer.tsx";
import { listenToBoardKeys } from "../keyboard/boardKeys.ts";
import { listenToClipboard } from "../clipboardEvents.ts";
import { chooseFiles } from "../fileDialog.ts";
import { PageCommands } from "../pageCommands/pageCommands.ts";
import { useAppStore } from "../store/appStore.ts";
import { useBoardStore } from "../store/boardStore.ts";
import type { PageCall } from "../toolSlots.ts";
import { useBoardToastHold } from "../toastHold.ts";
import { linkVaultOf } from "./boardScreenChrome.tsx";
import { IMPORT_INPUT, openPictureInput } from "./boardImport.tsx";

/**
 * No entries, one array for every read of a vault with none.
 */
export const NO_ENTRIES: readonly never[] = Object.freeze([]);

/**
 * Opens the board's controller, and the page's command runner over its screen, for as long as
 * the board is on screen, feeding the store.
 */
export function useController(
  bridge: Bridge,
  board: string,
  host: React.RefObject<HTMLDivElement | null>,
  layer: KitCardLayer,
): {
  controller: BoardController | null;
  commands: PageCommands | null;
  revision: number;
  framesRevision: number;
} {
  const [opened, setOpened] = useState<
    { controller: BoardController; commands: PageCommands } | null
  >(null);
  const [revision, setRevision] = useState(0);
  const [framesRevision, setFramesRevision] = useState(0);
  useEffect(() => {
    const store = useBoardStore.getState();
    store.reset();
    // The runner is made once the controller is; a menu row's view command waits for it.
    let commands: PageCommands | null = null;
    // An open menu closes when the view moves or a gesture starts on the canvas.
    const closeMenu = () => {
      if (useBoardStore.getState().menu !== null) store.openMenu(null);
    };
    // Answers a script's read only questions about what the canvas draws (boardInspection.ts).
    const inspection = new BoardInspector(
      document,
      () => opened.dropperScene,
      () => hostBoxOf(host.current, board),
      // A block's picture is painted as the frames panel paints a frame's (boardInspection.ts).
      async (id, block) => {
        const pictures = opened.boardFrames.pictures;
        const source = pictures?.source([id]) ?? null;
        const made = source === null
          ? null
          : await pictures?.paint(source, pictureScale(block.w, block.h));
        return made?.png ?? null;
      },
    );
    const opened = new BoardController(board, bridge, {
      tool: followTool,
      camera: (camera, zoomTarget) => {
        closeMenu();
        store.setCamera(camera, zoomTarget);
        inspection.moved();
      },
      zoomTarget: (zoom) => store.setZoomTarget(zoom),
      selection: store.setSelection,
      menu: (at, block, point) => store.openMenu({ at, block, board: point }),
      pickForLine: (at, drop) => store.openMenu({ at, block: undefined, drop }),
      message: store.say,
      offer: (text, action, seconds) =>
        store.setOffer({ text, action, ...(seconds === undefined ? {} : { seconds }) }),
      notice: (text) => store.notify(text),
      peers: store.setPeers,
      own: store.setOwn,
      sticky: bulkSticky,
      linkPreviews: () => useAppStore.getState().app?.preferences?.linkPreviews === "on",
      gesture: (kind) => {
        if (kind !== null) closeMenu();
      },
      exportBoard: (picture) =>
        picture === undefined ? store.setExporting(true) : store.openPictureExport(picture),
      importFiles: (folder) => chooseImport(folder, bridge, board, IMPORT_INPUT),
      openPictures: (at, replace) => openPictureInput({ at, replace: replace ?? null }),
      openFiles: chooseFiles,
      altText: (block) => store.setAltTextFor(block),
      crop: (cropping) => store.setCropping(cropping),
      history: store.setHistory,
      background: store.setBackground,
      command: (command, input) => runCall(commands, { command, input }),
      changed: () => {
        setRevision((value) => value + 1);
        inspection.moved();
      },
      unavailable: () => store.setStopped(true),
      newerFormat: () => store.setNewerFormat(true),
      loading: store.setBoardLoad,
      preview: store.setBoardPreview,
      layers: store.setLayers,
      find: store.setFind,
      frames: () => setFramesRevision((value) => value + 1),
    }, layer);
    // Back opens the board at the view it was left at, with the link's card selected.
    const arrival = useAppStore.getState().takeArrival(board);
    if (arrival !== null) opened.arriveAt(arrival);
    commands = new PageCommands(boardPort(opened));
    store.setCommands(commands);
    // The title bar's board menu runs its rows on this board, as the keys and the rail do.
    const runner = commands;
    store.setRunner({
      run: (call) => runCall(runner, call),
      get snapToGrid() {
        return opened.snapToGrid;
      },
    });
    // The board link cards follow the vault: a linked board renamed, moved, deleted or restored
    // draws its cards again (ADR-0072).
    opened.vaultChanged(linkVaultOf(useAppStore.getState().app));
    const stopVault = useAppStore.subscribe((state) => opened.vaultChanged(linkVaultOf(state.app)));
    // Back from a block link to blocks on this same board returns to the view it left (#1253).
    const stopReturn = useAppStore.subscribe((state) => {
      if (state.viewReturn === null) return;
      const view = useAppStore.getState().takeViewReturn();
      if (view !== null) opened.returnTo(view);
    });
    if (host.current !== null) {
      void opened.open(host.current).catch((error) => store.say(failure(String(error))));
    }
    inspection.start();
    setOpened({ controller: opened, commands });
    // Leaving the page (quitting, reloading) ends an open edit first, sending what was typed,
    // and saves where the board is viewed.
    const leaving = () => {
      opened.endEdits();
      opened.keepCamera();
    };
    addEventListener("pagehide", leaving);
    const made = commands;
    return () => {
      stopVault();
      stopReturn();
      removeEventListener("pagehide", leaving);
      inspection.stop();
      // The main menu stops reaching this board's commands as it goes.
      if (useBoardStore.getState().commands === made) {
        useBoardStore.getState().setCommands(null);
      }
      useBoardStore.getState().setRunner(null);
      opened.close();
    };
  }, [board, bridge, host, layer]);
  return {
    controller: opened?.controller ?? null,
    commands: opened?.commands ?? null,
    revision,
    framesRevision,
  };
}

/**
 * Runs a registered command from the chrome, showing why when it is refused.
 */
export function runCall(
  commands: Pick<PageCommands, "run"> | null,
  call: PageCall,
): void {
  try {
    commands?.run(call.command, call.input);
  } catch (error) {
    useBoardStore.getState().say(
      failure(error instanceof Error ? error.message : String(error)),
    );
  }
}

/**
 * The board's keyboard shortcuts through the dispatcher; messages that go away.
 */
export function useKeys(
  controller: BoardController | null,
  commands: PageCommands | null,
): void {
  useBoardToastHold();
  // A paste's other layout is offered for eight seconds (#194).
  const offer = useBoardStore((state) => state.offer);
  useEffect(() => {
    if (offer === null) return;
    const timer = setTimeout(
      () => useBoardStore.getState().setOffer(null),
      (offer.seconds ?? 8) * 1_000,
    );
    return () => clearTimeout(timer);
  }, [offer]);
  useEffect(() => {
    if (controller === null || commands === null) return;
    const stopKeys = listenToBoardKeys(boardPort(controller), commands, {
      // The "Single-key shortcuts" preference, on unless the person turned it off.
      singleKeys: () => useAppStore.getState().app?.preferences?.singleKeys !== "off",
      say: (message) => useBoardStore.getState().say(message),
    });
    // Ctrl with C, X and V are the browser's: its clipboard events reach the board here.
    const stopClipboard = listenToClipboard(controller.clipboard);
    const stopMouseBack = listenToMouseBack(commands);
    return () => {
      stopKeys();
      stopClipboard();
      stopMouseBack();
    };
  }, [controller, commands]);
}

/**
 * The mouse's back button (button 3) runs `app.board.back`, as Alt+Up does with nothing
 * selected, while a board link opened the board shown; otherwise it does nothing. Answers a
 * function that stops listening.
 */
export function listenToMouseBack(
  commands: Pick<PageCommands, "run">,
): () => void {
  const onBack = (event: MouseEvent) => {
    if (event.button !== 3 || useAppStore.getState().wayBack.length === 0) return;
    event.preventDefault();
    runCall(commands, { command: "app.board.back", input: {} });
  };
  addEventListener("mouseup", onBack);
  return () => removeEventListener("mouseup", onBack);
}

/**
 * What the board's cards may do: run a command through the page's runner or the core's, and name one.
 */
export function useCardActions(commands: PageCommands | null, bridge: Bridge): CardActions {
  const naming = useBoardStore((state) => state.naming);
  return useMemo(() => ({
    run: (command: CommandName, input: unknown) => runCall(commands, { command, input }),
    runApp: (command, input) => runAppCommand(bridge, command, input),
    naming,
  }), [commands, bridge, naming]);
}

/**
 * How the board's notes reach the core, for the parts a plugin adds to them (`notePart.ts`): the
 * Solve plugin asks for the words a note's editor offers and the colors of its lines.
 */
export function useBoardCall(bridge: Bridge, board: string): BoardCall {
  return useMemo(() => ({ board, call: (method, params) => bridge.call(method, params) }), [
    bridge,
    board,
  ]);
}
