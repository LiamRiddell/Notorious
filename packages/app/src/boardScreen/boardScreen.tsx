/**
 * @module
 *
 * The board screen: a board open in the window, from its controller to its chrome.
 */
import { failure } from "../boardMessage.ts";
import { PointedContentContext } from "../blocks/shared/pointedContext.ts";
import { type ReactNode, useEffect, useMemo, useRef } from "react";
import { BOARD_REOPENED } from "@notorious/protocol";
import type { Bridge } from "../bridge.ts";
import { PluginBoardDialogs, PluginBoardLayers } from "../plugins/pluginBoardViews.tsx";
import { boardPort } from "../boardPort.ts";
import { CardActionsContext } from "../blocks/shared/cardActions.ts";
import { BoardContexts } from "../boardContexts.tsx";
import { DiagramDrawingsContext } from "../diagramDrawings.ts";
import { checksSpelling, SpellCheckContext } from "../blocks/shared/spellCheck.ts";
import { TableCellsContext } from "../editing/cellContext.ts";
import { KitCardLayer } from "../kitCards/kitCardLayer.tsx";
import { KitCards } from "../kitCards/kitCards.tsx";
import { listenToLinkClicks } from "../linkClicks.ts";
import { BoardExport } from "../boardExport.tsx";
import { useTranslate } from "../language.ts";
import { WithMessages } from "../withMessages.tsx";
import { OpenAltTextField } from "../altTextField.tsx";
import { DrawAreaMode } from "../drawAreaMode.tsx";
import { ImageCropMode } from "../imageCropMode.tsx";
import {
  askCall,
  BoardPrompt,
  promptShown,
  useBoardHadBlocks,
  usePromptHidden,
} from "../boardPrompt.tsx";
import { ScreenFramePublisher } from "../screenFramePublisher.tsx";
import { shownGrid, useBoardStore } from "../store/boardStore.ts";
import { useAppStore } from "../store/appStore.ts";
import { UndoStepToast } from "../undoToastView.tsx";
import { useBoardPreferences } from "../boardPreferences.ts";
import { useReadOnly } from "../boardReadOnly.ts";
import { getUpdate, ReadOnlyBanner } from "../readOnlyBanner.tsx";
import { type DropperHost, Eyedropper } from "../eyedropper.tsx";
import {
  runCall,
  useBoardCall,
  useCardActions,
  useController,
  useKeys,
} from "./boardScreenHooks.tsx";
import {
  BoardChrome,
  BoardLinkPicker,
  BoardMenu,
  BoardToast,
  BoardToolbar,
} from "./boardScreenChrome.tsx";
import { ImportInput, PictureInput } from "./boardImport.tsx";

/**
 * A board on screen. It draws once the English of the board's panels and chrome, of its
 * toolbars, menus and edits and of the block views has arrived (ADR-0275): the board code that is
 * not React says the words of the panels as it works, so they must be in hand before it starts,
 * and the kinds' toolbars, menu rows, cards and editors say theirs when they draw.
 */
export function BoardScreen(
  props: {
    readonly bridge: Bridge;
    readonly board: string;
    readonly name: string;
  },
): ReactNode {
  return (
    <WithMessages slice="boardPanels">
      <WithMessages slice="blockToolbars">
        <WithMessages slice="blockViews">
          <OpenBoardScreen {...props} />
        </WithMessages>
      </WithMessages>
    </WithMessages>
  );
}

/**
 * The board on screen, once its messages are in.
 */
function OpenBoardScreen(
  props: {
    readonly bridge: Bridge;
    readonly board: string;
    readonly name: string;
  },
): ReactNode {
  const translate = useTranslate();
  const host = useRef<HTMLDivElement>(null);
  const layer = useMemo(() => new KitCardLayer(), []);
  const { controller, commands, revision, framesRevision } = useController(
    props.bridge,
    props.board,
    host,
    layer,
  );
  useKeys(controller, commands);
  const kept = useBoardPreferences(controller);
  // Ctrl+click on a link in a card follows it as a block's link is followed: the first link to
  // each site asks, then the core opens it in the person's browser (#170).
  useEffect(() => {
    const element = host.current;
    if (controller === null || element === null) return;
    const port = boardPort(controller);
    return listenToLinkClicks(element, (url) => void port.openAddress(url));
  }, [controller]);
  const grid = useBoardStore(shownGrid);
  useEffect(() => controller?.setGridStyle(grid), [controller, grid]);
  const menu = useBoardStore((state) => state.menu);
  const chromeHidden = useBoardStore((state) => state.chromeHidden);
  const message = useBoardStore((state) => state.message);
  const messageAction = useBoardStore((state) => state.messageAction);
  const messageTone = useBoardStore((state) => state.messageTone);
  const offer = useBoardStore((state) => state.offer);
  const notice = useBoardStore((state) => state.notice);
  const exportedTo = useBoardStore((state) => state.exportedTo);
  const stopped = useBoardStore((state) => state.stopped);
  const undo = useBoardStore((state) => state.undo);
  const refusal = useBoardStore((state) => state.refusal);
  const exporting = useBoardStore((state) => state.exporting);
  const renaming = useAppStore((state) => state.renaming);
  const agentsReady = useBoardStore((state) => state.agentsReady);
  const linkPicker = useBoardStore((state) => state.linkPicker);
  const picking = useBoardStore((state) => state.picking);
  const dropper = useMemo(
    (): DropperHost | null =>
      controller === null ? null : {
        scene: () => controller.dropperScene,
        canvas: () => host.current,
        restyle: (ids, patch) => controller.styles.restyle(ids, patch),
        say: (message) => controller.say(message),
      },
    [controller],
  );
  const cardActions = useCardActions(commands, props.bridge, host);
  const boardCall = useBoardCall(props.bridge, props.board);
  // "Check spelling", on unless the person turned it off (#212).
  const spelling = useAppStore((state) => checksSpelling(state.app?.preferences?.spelling));
  const readOnly = useReadOnly(controller, props.board);
  const surfaceListener = useMemo(
    () =>
      controller === null ? null : (element: HTMLElement) => controller.listenToSurface(element),
    [controller],
  );
  // The empty board's prompt box, until the board has blocks or it is hidden for this visit.
  const blockCount = controller?.blocks().length ?? 0;
  const [promptHidden, hidePrompt] = usePromptHidden(blockCount);
  const hadBlocks = useBoardHadBlocks(props.board, blockCount);
  const prompt = controller !== null && readOnly === null &&
    promptShown(controller.loaded, blockCount, promptHidden);
  return (
    <div className="nui-workspace" data-surface="board">
      <ScreenFramePublisher
        board={props.board}
        insets={controller?.insets ?? null}
        surface={host}
      />
      <main
        className="nui-lifted flex min-w-0 flex-1 flex-col"
        aria-label={translate("scr.board", { name: props.name })}
      >
        <div
          ref={host}
          className="nui-canvas relative flex-1 outline-none"
          role="region"
          aria-label={props.name}
          tabIndex={-1}
          data-grid={grid === "none" ? "hidden" : "shown"}
          data-grid-style={grid}
          data-revision={revision}
          onPointerDownCapture={(event) => {
            // A press on the canvas itself, around the prompt box, hides it for this visit;
            // presses on the box, its menus and dialogs, or the chrome do not.
            const target = event.target;
            if (
              prompt &&
              (target === host.current || target instanceof HTMLCanvasElement)
            ) {
              hidePrompt();
            }
          }}
        >
          <CardActionsContext.Provider value={cardActions}>
            <BoardContexts call={boardCall}>
              <SpellCheckContext.Provider value={spelling}>
                <PointedContentContext.Provider
                  value={controller?.pointedContent.content ?? null}
                >
                  <TableCellsContext.Provider value={controller?.boardEditor ?? null}>
                    <DiagramDrawingsContext.Provider value={controller?.diagramDrawings ?? null}>
                      <KitCards
                        layer={layer}
                        edits={controller?.edits ?? null}
                        held={controller?.boardEditor ?? null}
                        listenToSurface={surfaceListener}
                      />
                    </DiagramDrawingsContext.Provider>
                  </TableCellsContext.Provider>
                </PointedContentContext.Provider>
              </SpellCheckContext.Provider>
            </BoardContexts>
          </CardActionsContext.Provider>
          {controller === null ? null : <PluginBoardLayers />}
          {picking === null || dropper === null ? null : (
            <Eyedropper
              host={dropper}
              picking={picking}
              onDone={() => useBoardStore.getState().setPicking(null)}
            />
          )}
          {controller === null || readOnly !== null || chromeHidden
            ? null
            : <BoardToolbar controller={controller} surface={host} />}
          <BoardChrome
            controller={controller}
            commands={commands}
            surface={host}
            revision={revision}
            framesRevision={framesRevision}
            readOnly={readOnly !== null}
            name={props.name}
            bridge={props.bridge}
            board={props.board}
            smartDrawing={kept.smartDrawing}
          />
          <ReadOnlyBanner reason={readOnly} onUpdate={() => getUpdate(props.bridge)} />
          {!prompt || controller === null ? null : (
            <BoardPrompt
              listenToSurface={surfaceListener ?? undefined}
              autoFocus={!renaming && !hadBlocks}
              agents={agentsReady}
              onClose={hidePrompt}
              actions={{
                addNote: (text) => void controller.addNote(text),
                ask: (question) => runCall(commands, askCall(question)),
                add: (kind) => void controller.add(kind),
                addStart: (point) => void controller.addStart(point),
                make: (command) => runCall(commands, { command, input: {} }),
              }}
            />
          )}
          {controller === null
            ? null
            : <ImageCropMode controller={controller} revision={revision} />}
          <DrawAreaMode listenToSurface={surfaceListener ?? undefined} />
          {linkPicker === null || controller === null ? null : (
            <BoardLinkPicker
              controller={controller}
              board={props.board}
              pick={linkPicker}
            />
          )}
        </div>
      </main>
      {menu === null || controller === null
        ? null
        : <BoardMenu controller={controller} menu={menu} />}
      <BoardToast
        message={message}
        messageAction={messageAction}
        messageTone={messageTone}
        offer={offer}
        notice={notice}
        refusal={refusal}
        undo={undo}
        exportedTo={exportedTo}
        stopped={stopped}
        onReopen={() => {
          useBoardStore.getState().setStopped(false);
          void props.bridge.command(
            "app.board.reopen",
            { board: props.board },
            BOARD_REOPENED,
          )
            .catch((error: unknown) => useBoardStore.getState().say(failure(String(error))));
        }}
        onUndo={() => {
          useBoardStore.getState().notify(null);
          for (let step = 0; step < undo; step++) {
            void controller?.history(
              "undo",
            );
          }
        }}
      />
      <UndoStepToast board={props.board} step={(step) => void controller?.history(step)} />
      {controller === null ? null : <PictureInput controller={controller} />}
      {controller === null ? null : <OpenAltTextField edit={controller.altText} />}
      {controller === null ? null : (
        <ImportInput
          controller={controller}
          bridge={props.bridge}
          board={props.board}
        />
      )}
      {controller === null ? null : <PluginBoardDialogs />}
      {!exporting ? null : (
        <BoardExport
          bridge={props.bridge}
          board={props.board}
          name={props.name}
          controller={controller}
        />
      )}
    </div>
  );
}
