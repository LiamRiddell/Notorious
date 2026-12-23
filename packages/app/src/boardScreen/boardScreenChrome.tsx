/**
 * @module
 *
 * The chrome of the board screen: the menu, the toolbar, the link picker, the toast and the chrome that holds them.
 */
import { failure, toastParts } from "../boardMessage.ts";
import { RegionBoundary } from "../regionBoundary.tsx";
import { memo, type ReactNode, useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import type { Point } from "@notorious/canvas";
import { APP_SNAPSHOT, DEFAULT_LAYER_ID } from "@notorious/protocol";
import { Nui } from "@notorious/ui/kit";
import type { Bridge } from "../bridge.ts";
import { BoardController } from "../boardController.ts";
import { BoardMinimap } from "../boardMinimap.tsx";
import { BoardPresence, BoardZoom } from "../boardChrome.tsx";
import { EdgeChips } from "../edgeChips.tsx";
import {
  PluginBoardPanels,
  PluginBoardViews,
  PluginPresentingViews,
  usePresenceTrailing,
} from "../plugins/pluginBoardViews.tsx";
import { EmbedLayer } from "../embedLayer.tsx";
import { LoadingPill } from "../loadingPill.tsx";
import { BannerLaneHost } from "../bannerSlot.tsx";
import { BoardPreviewImage } from "../boardPreviewImage.tsx";
import { controllerLinks } from "../boardPort.ts";
import type { ActionTarget, MenuRow } from "../blocks/shared/contract.ts";
import type { LinkVault } from "../boardLinks.ts";
import { LinkPicker } from "../linkPicker.tsx";
import { ContextToolbar } from "../contextToolbar.tsx";
import { useTranslate } from "../language.ts";
import { menuEntries, menuLabel } from "../menuEntries.ts";
import { PopupMenu } from "../overlays.tsx";
import { PageCommands } from "../pageCommands/pageCommands.ts";
import { type LinkPick, type Menu } from "../store/boardStoreTypes.ts";
import { useAppStore } from "../store/appStore.ts";
import { useBoardStore } from "../store/boardStore.ts";
import type { AppSnapshot } from "../types.ts";
import { RailColumn } from "../railColumn.tsx";
import type { PageCall } from "../toolSlots.ts";
import type { EditAction } from "../editing/editController/editTypes.ts";
import { SHOW_IN_EXPLORER, useExplorer } from "../explorer.tsx";
import type { MessageTone } from "../boardMessage.ts";
import { ToastLayer } from "../toastLayer.tsx";
import { ShortcutsSheet } from "../shortcutsSheet.tsx";
import { FindBar } from "../findBar.tsx";
import { STORE_AGENTS } from "../agentsWatch.ts";
import { CommandPalette } from "../commandPaletteView.tsx";
import { boardPaletteSource } from "../paletteSources.ts";
import { currentPlatform } from "../keyboard/keyPress.ts";
import { BoardSidePanel } from "../boardPanel.tsx";
import { BoardStop } from "../boardStop.tsx";
import { LinkField, LinkQuestion } from "../linkField.tsx";
import { PresetDialog } from "../presetDialog.tsx";
import { focusBoard as focusBoardStop } from "../boardFocus.ts";
import { NO_ENTRIES, runCall } from "./boardScreenHooks.tsx";

/**
 * The right-click menu: the board's, or the selection's, composed from the kinds selected and
 * drawn again when their rows change.
 */
export function BoardMenu(
  props: { readonly controller: BoardController; readonly menu: Menu },
): ReactNode {
  const { controller, menu } = props;
  const instances = controller.instances;
  useSyncExternalStore(
    instances.subscribe,
    instances.snapshot,
    instances.snapshot,
  );
  // However a dropped line's picker closes (a choice, Escape, a click away, the view moving), the
  // controller settles the line; after a choice there is nothing left to settle.
  useEffect(() => () => {
    if (menu.drop !== undefined) controller.closeDrop(menu.drop);
  }, [controller, menu]);
  return (
    <PopupMenu
      at={menu.at}
      entries={menuEntries(controller, menu)}
      label={menuLabel(menu)}
      glass
      onClose={() => useBoardStore.getState().openMenu(null)}
    />
  );
}

/**
 * The context toolbar over the canvas, wired to the board's controller. It draws apart from the
 * board screen, so nothing the screen draws again for draws the toolbar again.
 */
export const BoardToolbar = memo(function BoardToolbar(
  props: {
    readonly controller: BoardController;
    readonly surface: React.RefObject<HTMLDivElement | null>;
  },
): ReactNode {
  const { controller, surface } = props;
  const menuOpen = useBoardStore((state) => state.menu?.fromMore === true);
  const focusBoard = useCallback(
    () => void focusBoardStop(document, surface.current),
    [surface],
  );
  const lockedBy = useCallback((id: string) => controller.lockedBy(id), [
    controller,
  ]);
  const self = useCallback(() => controller.self(), [controller]);
  const run = useCallback(
    (does: ActionTarget) => controller.runAction(does, undefined),
    [
      controller,
    ],
  );
  // More opens the selection's menu, as a right-click on the selection does; a line's for
  // selected lines (#62).
  const more = useCallback((at: Point, extra: readonly MenuRow[]) => {
    const block = controller.selection[0] ?? controller.connectorSelection[0];
    if (block !== undefined) {
      useBoardStore.getState().openMenu({ at, block, extra, fromMore: true });
    }
  }, [controller]);
  const say = useCallback((message: string) => controller.say(message), [controller]);
  const listenToSurface = useCallback(
    (element: HTMLElement) => controller.listenToSurface(element),
    [controller],
  );
  return (
    <ContextToolbar
      instances={controller.instances}
      connectors={controller.connectorOffers}
      presenter={controller.toolbar}
      edits={controller.edits}
      lockedBy={lockedBy}
      self={self}
      agents={STORE_AGENTS}
      cells={controller.boardEditor}
      run={run}
      more={more}
      listenToSurface={listenToSurface}
      menuOpen={menuOpen}
      focusBoard={focusBoard}
      styles={controller.styles}
      say={say}
    />
  );
});

/**
 * The parts of the open vault the board link cards read their boards from.
 */
export function linkVaultOf(app: AppSnapshot | null): LinkVault {
  return {
    entries: app?.entries ?? [],
    removed: app?.removed,
    summaries: app?.summaries,
  };
}

/**
 * The board picker while it is open, choosing through the board link commands.
 */
export function BoardLinkPicker(
  props: {
    readonly controller: BoardController;
    readonly board: string;
    readonly pick: LinkPick;
  },
): ReactNode {
  const entries = useAppStore((state) => state.app?.entries ?? NO_ENTRIES);
  const links = useMemo(() => controllerLinks(props.controller), [
    props.controller,
  ]);
  const close = () => useBoardStore.getState().openLinkPicker(null);
  return (
    <LinkPicker
      entries={entries}
      board={props.board}
      pick={props.pick}
      onChoose={(document) => void links.chosen(props.pick, document)}
      onNewBoard={() => void links.fresh(props.pick)}
      onClose={close}
    />
  );
}

/**
 * The board's toast: a failure, a refusal, or something that went well, with Undo when it
 * changed the board.
 */
export function BoardToast(
  props: {
    readonly message: string | null;
    /**
     * How the message is drawn and announced: danger for a failure, neutral for what worked.
     */
    readonly messageTone?: MessageTone;
    /**
     * The message's one action (Restore, Edit again), if it offers one.
     */
    readonly messageAction?: EditAction | null;
    /**
     * Another way to lay out what was just pasted (#194), with its one action.
     */
    readonly offer?: { readonly text: string; readonly action: EditAction } | null;
    readonly notice: string | null;
    readonly refusal:
      | { readonly title: string; readonly description: string }
      | null;
    readonly undo: number;
    /**
     * The folder an export just wrote, offered with Show in File Explorer.
     */
    readonly exportedTo?: string | null;
    /**
     * The board stopped after failing too often: say so, with Reopen.
     */
    readonly stopped?: boolean;
    readonly onReopen?: () => void;
    readonly onUndo: () => void;
  },
): ReactNode {
  const translate = useTranslate();
  if (props.stopped === true) {
    return (
      <ToastLayer>
        <Nui.Toast
          tone="danger"
          title={translate("scr.stopped")}
          description={translate("scr.stopHint")}
          action={translate("scr.reopen")}
          onAction={props.onReopen}
        />
      </ToastLayer>
    );
  }
  const explorer = useExplorer();
  const folder = props.exportedTo ?? null;
  const show = explorer === null || folder === null
    ? {}
    : { action: SHOW_IN_EXPLORER, onAction: () => explorer(folder) };
  const action = props.messageAction ?? null;
  const description = props.message === null ? null : toastParts(props.message).description;
  const offer = props.offer ?? null;
  const toast = props.message !== null
    ? (
      <Nui.Toast
        tone={props.messageTone ?? "neutral"}
        title={toastParts(props.message).title}
        {...(description === null ? {} : { description })}
        {...(action === null ? {} : {
          action: action.label,
          onAction: () => {
            useBoardStore.getState().say(null);
            action.run();
          },
        })}
      />
    )
    : offer !== null
    ? (
      <Nui.Toast
        tone="neutral"
        title={offer.text}
        action={offer.action.label}
        onAction={() => {
          useBoardStore.getState().setOffer(null);
          offer.action.run();
        }}
        onDismiss={() => useBoardStore.getState().setOffer(null)}
      />
    )
    : props.refusal !== null
    ? (
      <Nui.Toast
        tone="warning"
        title={props.refusal.title}
        description={props.refusal.description}
      />
    )
    : props.notice !== null
    ? (
      <Nui.Toast
        tone="success"
        title={props.notice}
        {...(props.undo > 0 ? { action: translate("scr.undo"), onAction: props.onUndo } : show)}
      />
    )
    : null;
  if (toast === null) return null;
  return <ToastLayer>{toast}</ToastLayer>;
}

/**
 * The chrome over the board. It draws again only when its own state changes, never when the
 * screen around it does (an edit opening, a message).
 */
export const BoardChrome = memo(function BoardChrome(
  props: {
    readonly controller: BoardController | null;
    readonly commands: PageCommands | null;
    readonly surface: React.RefObject<HTMLDivElement | null>;
    readonly revision: number;
    /**
     * Goes up each time the board's frames change, for the Frames panel (#104).
     */
    readonly framesRevision: number;
    /**
     * Whether the board is read-only (#237): the rail offers Select and Hand alone.
     */
    readonly readOnly: boolean;
    readonly name: string;
    readonly bridge: Bridge;
    readonly board: string;
    /**
     * Whether the device's Smart drawing preference is on (#168), for the Pen flyout's last row.
     */
    readonly smartDrawing: boolean;
  },
): ReactNode {
  const { controller, commands, surface, revision, bridge } = props;
  // The Pen flyout's Smart drawing row sets the device's preference through the core, as the
  // board menu's switch does; a refusal is said on the board.
  const preference = useCallback((name: string, value: string) => {
    void bridge.command("app.preference.set", { name, value }, APP_SNAPSHOT).then(
      (snapshot) => useAppStore.getState().setApp(snapshot),
      (error) =>
        useBoardStore.getState().say(
          failure(error instanceof Error ? error.message : String(error)),
        ),
    );
  }, [bridge]);
  // The Pen flyout's presets are the core's, changed by its registered commands (#1100).
  const penPresets = useAppStore((state) => state.app?.penPresets);
  const penCommand = useCallback((name: string, input: Readonly<Record<string, unknown>>) => {
    void bridge.command(name, input, APP_SNAPSHOT).then(
      (snapshot) => useAppStore.getState().setApp(snapshot),
      (error) =>
        useBoardStore.getState().say(
          failure(error instanceof Error ? error.message : String(error)),
        ),
    );
  }, [bridge]);
  const vault = useAppStore((state) => state.app?.vault?.id ?? null);
  const run = useCallback((call: PageCall) => runCall(commands, call), [
    commands,
  ]);
  // A player put away by the board (its card left the screen) and one the person closes (Escape,
  // Close player), which hands the keyboard back to the board (#182).
  const stopPlayer = useCallback(
    () => run({ command: "app.embed.deactivate", input: {} }),
    [run],
  );
  const closePlayer = useCallback(() => {
    stopPlayer();
    void focusBoardStop(document, surface.current);
  }, [stopPlayer, surface]);
  const insets = controller?.insets ?? null;
  // A block dragged from the rail lands on the board point under the pointer (#534).
  const fromScreen = useCallback(
    (client: { readonly x: number; readonly y: number }) => controller?.fromScreen(client),
    [controller],
  );
  // The commands the palette lists are those of this board, run the way a key runs them.
  const paletteSource = useMemo(
    () => boardPaletteSource(commands, run, currentPlatform(), bridge),
    [commands, run, bridge],
  );
  const layerOf = useCallback(
    (id: string) => controller?.layerOf(id) ?? DEFAULT_LAYER_ID,
    [controller],
  );
  // A start view set or cleared bumps the revision, as a reshaping change does.
  const startView = useMemo(() => (controller?.startView ?? null) !== null, [
    controller,
    revision,
  ]);
  // While the frames are presented (#235) the slide is all there is: no rail, panels or bars.
  const presenting = useBoardStore((state) => state.presenting);
  const hidden = useBoardStore((state) => state.chromeHidden);
  // What the plugins draw beside the people on the board (the Comments button, #209).
  const trailing = usePresenceTrailing({ run });
  // A link followed from a slide may ask first about a site, so its question is drawn here too.
  if (presenting) {
    return (
      <>
        <PluginPresentingViews
          run={run}
          linkedAt={(point, held) => controller?.linkedAt(point, held)}
        />
        <LinkQuestion open={(href) => void controller?.openLink(href)} />
      </>
    );
  }
  // With the controls hidden (#207, Ctrl+\) the board is all there is, but Find, the command
  // palette and the dialogs a command opens still open.
  if (hidden) {
    return (
      <>
        <BoardStop name={props.name} source={controller} revision={revision} />
        <FindBar insets={insets} surface={surface} run={run} />
        <CommandPalette source={paletteSource} />
        <LinkField run={run} />
        <LinkQuestion open={(href) => void controller?.openLink(href)} />
        <PresetDialog port={controller?.presets} />
      </>
    );
  }
  return (
    <>
      <RailColumn
        insets={insets}
        run={run}
        surface={surface}
        readOnly={props.readOnly}
        fromScreen={fromScreen}
        smartDrawing={props.smartDrawing}
        preference={preference}
        {...(penPresets === undefined ? {} : { penPresets })}
        penCommand={penCommand}
      />
      <BoardPresence
        insets={insets}
        surface={surface}
        run={run}
        {...(controller === null || trailing === undefined ? {} : { trailing })}
      />
      <BoardPreviewImage />
      <BannerLaneHost insets={insets} surface={surface} />
      <LoadingPill retry={() => controller?.retryOpen()} />
      <EmbedLayer
        controller={controller}
        revision={revision}
        stop={stopPlayer}
        close={closePlayer}
      />
      <PluginBoardViews insets={insets} surface={surface} run={run} />
      <EdgeChips run={run} />
      <BoardStop name={props.name} source={controller} revision={revision} />
      <BoardZoom
        insets={insets}
        surface={surface}
        run={run}
        startView={startView}
        map={
          <BoardMinimap
            source={controller}
            surface={surface}
            revision={revision}
            control={controller}
            run={run}
          />
        }
      />
      <ShortcutsSheet insets={insets} surface={surface} />
      {/* Each panel that throws is replaced by its card, and the board keeps working (#1275). */}
      {controller === null ? null : (
        <PluginBoardPanels
          insets={insets}
          surface={surface}
          run={run}
          layerOf={layerOf}
          frames={controller.boardFrames}
          framesRevision={props.framesRevision}
        />
      )}
      <FindBar insets={insets} surface={surface} run={run} />
      <CommandPalette source={paletteSource} />
      <RegionBoundary region="side-panel">
        <BoardSidePanel
          bridge={props.bridge}
          controller={controller}
          board={props.board}
          vault={vault}
          insets={insets}
          surface={surface}
          run={run}
        />
      </RegionBoundary>
      {/* Link to's field and the question before a new site opens (#226). */}
      <LinkField run={run} />
      <LinkQuestion open={(href) => void controller?.openLink(href)} />
      {/* Save style as preset's name (#223). */}
      <PresetDialog port={controller?.presets} />
    </>
  );
});
