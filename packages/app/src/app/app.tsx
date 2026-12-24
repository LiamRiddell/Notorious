/**
 * @module
 *
 * The app: the window's whole page, from the vault to the board.
 */
import { madeWithin, showsVault } from "../vaultMaking.ts";
import { APP_SNAPSHOT, LINK_OPENED } from "@notorious/protocol";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { useMoreContrast, useReduceMotion, useTheme } from "../appearancePreferences.ts";
import { type Bridge, unlessCoreFailed } from "../bridge.ts";
import { useNavigation } from "../navWiring.tsx";
import { sayUpdateRefusal } from "../linkOpening.ts";
import { navActions, sayRefusal } from "../navigation.ts";
import { CoreFailure, CoreRecovery } from "../coreFailure.tsx";
import { useAppStore } from "../store/appStore.ts";
import { useBoardStore } from "../store/boardStore.ts";
import { attachEmbedPreviews, useEmbedPreviewReset } from "../embedPreviewStore.ts";
import { attachLinkPreviews } from "../linkPreviewStore.ts";
import { useBoardMenu } from "../boardMenuWiring.ts";
import { AppTitleBar } from "../titleBar.tsx";
import { NavigationDock } from "../navigationDock.tsx";
import { searchNotesThroughCore } from "../navigationNotes.ts";
import { markExpanded } from "../navigationPanelModel.ts";
import { useNavStore } from "../navStore.ts";
import { newBoardParent, useHomeProject } from "../homeProject.ts";
import { BoardIslandContext, type BoardIslandState } from "../boardIsland.tsx";
import { ConnectionBannerFromStore } from "../connectionBanner.tsx";
import { hearRecovery } from "../coreRestarting.ts";
import { ExplorerContext, type ExplorerShower } from "../explorer.tsx";
import { createBoardFrom, renameShown, usePendingBoard } from "../newBoards.ts";
import { startingPoint } from "../startingPoints.ts";
import {
  type FolderChooser,
  FolderChooserContext,
  type SaveChooser,
  SaveChooserContext,
} from "../folderField.tsx";
import { currentPlatform } from "../keyboard/keyPress.ts";
import { CommandPalette } from "../commandPaletteView.tsx";
import { appPaletteSource } from "../paletteSources.ts";
import { bridgeRecipes, withRecipes } from "../recipePalette.ts";
import { LaunchScreen } from "../launchScreen.tsx";
import { CrashNotice } from "../crashNotice.tsx";
import { RecoveredNotice, RegionBoundary } from "../regionBoundary.tsx";
import {
  notesOpenThemselves,
  ReloadToast,
  updateMenuEntries,
  UpdateToast,
  WhatsNewSheet,
} from "../whatsNew.tsx";
import { CloseConfirm, closeWarning } from "../closeConfirm.tsx";
import { SkippedToast } from "../vaultHealth.tsx";
import { PopupMenu } from "../overlays.tsx";
import { closeWindow, quitApp } from "../windowFrame.ts";
import { mainMenuEntries } from "../mainMenu.ts";
import { mainMenuReturnTarget } from "../mainMenuReturn.ts";
import { mainMenuActions, mainMenuState } from "../mainMenuLive.ts";
import { VaultDialogs } from "../vaultDialogs.tsx";
import { backTarget } from "../wayBack.ts";
import { useShownBoard } from "../shownBoard.ts";
import { useGridPreference, useMinimapPreference, useWheelWriter } from "../viewPreferences.ts";
import { followRailChoices } from "../railChoices.ts";
import { connectPenPresets } from "../blocks/shared/penPresets.ts";
import { SkipLinks } from "../boardStop.tsx";
import { RAIL_SLOTS } from "../toolSlots.ts";
import { BoardDetailsDialog, boardDetailsSource, boardFolderPath } from "../boardDetails.tsx";
import { translate, useMessagesReady } from "../language.ts";
import {
  boardMenuDoers,
  crashLogOf,
  duplicateBoard,
  showVaultFrom,
  titleBarBoard,
  useCore,
} from "./appActions.tsx";
import {
  Approvals,
  Screen,
  useLanguage,
  usePaletteKey,
  useSettingsKey,
  VaultTrouble,
} from "./appScreen.tsx";

/**
 * The app.
 */
export function App(props: { readonly bridge: Bridge }): ReactNode {
  const { bridge } = props;
  const app = useAppStore((state) => state.app);
  const board = useAppStore((state) => state.board);
  const failure = useAppStore((state) => state.failure);
  const failurePart = useAppStore((state) => state.failurePart);
  const reloading = useAppStore((state) => state.reloading);
  const onboarding = useAppStore((state) => state.onboarding);
  const { openBoard } = useAppStore.getState();
  const renaming = useAppStore((state) => state.renaming);
  const nameOffered = useAppStore((state) => state.nameOffered);
  const { setRenaming } = useAppStore.getState();
  // The screen's region, for its error boundary (#1275): Settings' section, the board, or Home.
  const region = useAppStore((state) => state.settings) ?? board?.documentId ?? "home";
  useCore(bridge);
  // The navigation panel's search of notes on every board asks the core, as an agent's does.
  const searchNotes = useMemo(() => searchNotesThroughCore(bridge), [bridge]);
  // A restart reopens on the board last shown, and every board shown after is remembered.
  useShownBoard(bridge, app, board);
  useTheme(app?.preferences?.theme ?? "system");
  useReduceMotion(app?.preferences?.motion);
  useMoreContrast(app?.preferences?.contrast);
  useLanguage(app?.preferences?.language);
  useMinimapPreference(bridge, app?.preferences?.minimap);
  useGridPreference(bridge, app?.preferences?.grid);
  useWheelWriter(bridge);
  // The titles and thumbnails of video links come from the core only while Link previews is on.
  useEffect(() => attachEmbedPreviews(bridge), [bridge]);
  useEffect(() => attachLinkPreviews(bridge), [bridge]);
  useEmbedPreviewReset();
  // The rail's flyout choices are kept on this device across restarts (#145).
  useEffect(() => followRailChoices(RAIL_SLOTS), []);
  // The next pen line takes the preset the core says is chosen (#1100).
  useEffect(() => {
    connectPenPresets(() => useAppStore.getState().app?.penPresets);
  }, []);
  // A board is read-only while the core does not answer, and writable again once it does (#237).
  useEffect(
    () => bridge.onConnection((connected) => useAppStore.getState().setCoreConnected(connected)),
    [bridge],
  );
  // The banner under the title bar says the watchdog is restarting the core while it does.
  useEffect(() => bridge.onRecovery(hearRecovery), [bridge]);
  useSettingsKey(app !== null && app.vault !== null && onboarding === null);
  usePaletteKey();
  const vaultOpen = app !== null && app.vault !== null && onboarding === null;
  // Off a board the palette also lists the vault's recipes, which it reads as it opens.
  const appSource = useMemo(
    () =>
      withRecipes(
        appPaletteSource(
          vaultOpen,
          () => useAppStore.getState().openSettings("general"),
          currentPlatform(),
          navActions,
        ),
        vaultOpen ? bridgeRecipes(bridge) : null,
      ),
    [vaultOpen, bridge],
  );
  // The main menu, open beside the panel's Main menu row (`anchor`) or under the mark.
  const [mainMenu, setMainMenu] = useState<{ readonly anchor: HTMLElement | null } | null>(null);
  // The panel is not on screen while Settings holds its place (ADR-0574), so the mark says closed.
  const settingsOpen = useAppStore((state) => state.settings !== null);
  const panelOpen = markExpanded(useNavStore((state) => state.docked === true), settingsOpen);
  // The launcher, the vault's home and the menus say their words from the vault slice; asking now,
  // as the app begins, overlaps the load with the core's first snapshot (ADR-0275).
  const vaultWords = useMessagesReady("vault");
  // Board details, from the board menu (#148).
  const [details, setDetails] = useState(false);
  // What's new: open from the main menu, or by itself once after a new version first runs.
  const [notesOpen, setNotesOpen] = useState(false);
  const notes = app?.whatsNew ?? null;
  const notesDue = useAppStore(notesOpenThemselves);
  const showNotes = notesOpen || notesDue;
  const runApp = (command: string) =>
    void bridge.command(command, {}, APP_SNAPSHOT).then(
      (snapshot) => useAppStore.getState().setApp(snapshot),
      // Getting the update opens its release page in the browser: when that cannot be done the
      // person is told and can copy the address (ADR-0676), never left with a press that did
      // nothing. A refusal of any other command changes nothing, as before.
      (error) =>
        command === "app.update.install"
          ? sayUpdateRefusal(error)
          : unlessCoreFailed(error, undefined),
    );
  // A restart stops the core, so it asks first whatever closing the window does. A release to
  // download only opens its page: nothing stops, so nothing is asked.
  const restart = () => {
    if (app?.update?.state === "ready" && app.update.page) return runApp("app.update.install");
    void bridge.call("app.close.check").then((value) => {
      const install = () => runApp("app.update.install");
      const warning = closeWarning(value, app?.vault?.name ?? translate("app.theVault"));
      if (warning === null) install();
      else {
        const title = translate("app.restartTitle");
        setClosing({ warning: { ...warning, title }, close: install });
      }
    }, (error) => {
      // A core that cannot say what a restart would stop installs at once, as before.
      unlessCoreFailed(error, undefined);
      runApp("app.update.install");
    });
  };
  const [closing, setClosing] = useState<
    { warning: { title: string; description: string }; close: () => void } | null
  >(null);
  // Closing asks first only when it would lose changes or stop an agent mid-change.
  const requestClose = (close: () => void) => {
    if (app?.preferences?.close !== "quit") return close();
    void bridge.call("app.close.check").then((value) => {
      const warning = closeWarning(value, app?.vault?.name ?? translate("app.theVault"));
      if (warning === null) close();
      else setClosing({ warning, close });
    }, close);
  };
  // Exit asks first whenever quitting would lose changes or stop an agent mid-change.
  const requestQuit = (quit: () => void) => {
    void bridge.call("app.close.check").then((value) => {
      const warning = closeWarning(value, app?.vault?.name ?? translate("app.theVault"));
      if (warning === null) quit();
      else {
        const title = translate("app.quitTitle");
        setClosing({ warning: { ...warning, title }, close: quit });
      }
    }, quit);
  };
  // Windows closed the last window without asking when quitting would lose something: this
  // window, opened again, asks now, once.
  const closeAsked = app?.closeAsked === true;
  useEffect(() => {
    if (!closeAsked) return;
    void bridge.call("app.close.seen").catch((error) => unlessCoreFailed(error, undefined));
    requestClose(closeWindow);
  }, [closeAsked]);
  const folderDialog = app?.folderDialog === true;
  const chooseFolder = useCallback<FolderChooser>(
    (request) => bridge.call("app.folder.choose", request),
    [bridge],
  );
  const chooseSaveFile = useCallback<SaveChooser>(
    (request) => bridge.call("app.file.save", request),
    [bridge],
  );
  const showInExplorer = useCallback<ExplorerShower>(
    (path) =>
      void bridge.call("command.run", { command: "app.folder.show", input: { path } }).catch(
        (error) => unlessCoreFailed(error, undefined),
      ),
    [bridge],
  );
  const entries = app?.entries ?? [];
  // The title bar names a board being made at once, never the board left behind (#2053).
  const pending = usePendingBoard((state) => state.pending);
  const shown = pending ?? titleBarBoard(entries, board);
  // Back, while a board link opened the board shown: the last board on the way back still here.
  const wayBack = useAppStore((state) => state.wayBack);
  const backTo = backTarget(wayBack, entries);
  const renameBoard = (name: string) => renameShown(bridge, pending, shown?.id ?? null, name);
  // While the frames are presented (#235) the window is the slide alone: no title bar.
  const presenting = useBoardStore((state) => state.presenting);
  // A new board goes beside the one shown, in its project (on Home, in the project Home shows),
  // opens, and is named straight away.
  const newBoard = () => {
    const home = useHomeProject.getState();
    const vaultId = app?.vault?.id ?? null;
    const parent = newBoardParent(
      entries,
      shown?.id ?? null,
      app?.vault?.recentBoards ?? [],
      home.vault === vaultId ? home.chosen : undefined,
    );
    return createBoardFrom(bridge, startingPoint("blank"), parent);
  };
  // The board menu behind the path's More (ADR-0046): its rows run on the board shown.
  const shownEntry = entries.find((entry) => entry.id === shown?.id);
  const detailsSource = boardDetailsSource(app, shownEntry, shown?.project ?? null);
  const boardMenu = useBoardMenu(
    app?.preferences?.theme ?? "system",
    boardMenuDoers({
      bridge,
      entry: shownEntry,
      rename: () => setRenaming(true),
      details: () => setDetails(true),
      reveal: () => {
        const folder = detailsSource === null ? null : boardFolderPath(detailsSource);
        if (folder !== null) showInExplorer(folder);
      },
    }),
    folderDialog,
  );
  // The arrows' menus, the Go to panel and its board rows' menus, the refusal notice, and the
  // navigation keys (ADR-0278).
  const navigation = useNavigation({
    bridge,
    entries,
    shown: shown?.id ?? null,
    enabled: app !== null && app.vault !== null && onboarding === null,
    newBoard,
    renameShown: () => setRenaming(true),
    duplicate: (entry) => duplicateBoard(bridge, entry),
  });
  // The board island inside the canvas holds the board's path and menu (ADR-0462).
  const island: BoardIslandState | null = shown === null || board?.documentId === null ? null : {
    board: shown,
    vault: app?.vault?.name ?? null,
    working: board?.documentId !== null && board?.documentId !== undefined &&
      (app?.working ?? []).includes(board.documentId),
    renaming: renaming && shown !== null,
    nameOffered: nameOffered && renaming && shown !== null,
    menu: { open: boardMenu.open, items: boardMenu.items },
    back: backTo === null ? null : {
      // A hop within this board goes back to a view of it, not to another board.
      label: backTo.id === shown.id ? translate("titleBar.previousView") : backTo.name,
      onBack: () => void useAppStore.getState().goBack(),
    },
    actions: {
      goTo: () => navActions.open(),
      go: (level) => navActions.go(level),
      boardMenu: boardMenu.setOpen,
      boardCommand: boardMenu.choose,
      commitRename: (name) => {
        setRenaming(false);
        if (name !== "" && name !== shown.name) {
          void renameBoard(name).catch(sayRefusal);
        }
      },
      cancelRename: () => setRenaming(false),
    },
  };
  // Until the core answers, and while the last vault reopens, the launch screen (S-LAUNCH).
  if (failure === null && (app === null || (app.opening ?? null) !== null)) {
    return (
      <div className="nui-app nui-root h-full">
        <LaunchScreen vault={app?.opening ?? null} />
      </div>
    );
  }
  return (
    <FolderChooserContext.Provider value={folderDialog ? chooseFolder : null}>
      <SaveChooserContext.Provider value={folderDialog ? chooseSaveFile : null}>
        <ExplorerContext.Provider value={folderDialog ? showInExplorer : null}>
          <BoardIslandContext.Provider value={island}>
            <div className="nui-app nui-root h-full">
              {shown === null || presenting ? null : <SkipLinks />}
              {/* A board has its own palette, with its commands; every other screen has this one. */}
              {(board?.documentId ?? null) === null ? <CommandPalette source={appSource} /> : null}
              {presenting ? null : (
                <AppTitleBar
                  updateReady={app?.update?.state === "ready"}
                  // The crash screen takes the minimal bar, whatever was open.
                  vault={failure === null && app !== null &&
                    app.vault !== null &&
                    onboarding === null}
                  navigationOpen={panelOpen}
                  actions={{
                    // The mark opens and closes the navigation panel (ADR-0462).
                    toggleNavigation: () => navActions.panel(),
                    // Search finds a place; the commands stay on Ctrl+/ (ADR-0278, parity pass 8).
                    search: () => navActions.open(),
                    requestClose,
                  }}
                />
              )}
              {app?.vault === null || app?.vault === undefined
                ? null
                : <VaultTrouble bridge={bridge} app={app} vault={app.vault} />}
              {/* A lost connection pushes the workspace down; it is never over the board. */}
              {failure === null && app !== null ? <ConnectionBannerFromStore /> : null}
              {failure !== null
                ? (
                  <CoreFailure
                    message={failure}
                    part={failurePart}
                    log={crashLogOf(bridge)}
                    onRetry={() => location.reload()}
                    version={app?.version}
                    openLink={(href) => bridge.command("app.link.open", { href }, LINK_OPENED)}
                  />
                )
                : app === null
                ? null
                : (
                  <NavigationDock
                    enabled={vaultOpen}
                    settingsShown={settingsOpen}
                    onMainMenu={(anchor) => setMainMenu({ anchor })}
                    onBoardMenu={navigation.onBoardMenu}
                    searchNotes={searchNotes}
                  >
                    {/* A screen that throws is replaced by its card; the title bar stays (#1275). */}
                    <RegionBoundary key={region} region="screen">
                      <Screen bridge={bridge} app={app} board={board} />
                    </RegionBoundary>
                  </NavigationDock>
                )}
              {navigation.overlay}
              {!mainMenu || !vaultWords ? null : (
                <PopupMenu
                  at={{ x: 8, y: 48 }}
                  {...(mainMenu.anchor === null
                    ? {}
                    : { anchor: mainMenu.anchor, placement: "top-start" as const })}
                  label={translate("app.mainMenu")}
                  hold
                  entries={[
                    ...updateMenuEntries(app?.update, notes, {
                      restart,
                      whatsNew: () => setNotesOpen(true),
                    }),
                    ...mainMenuEntries(
                      mainMenuState(app, shown !== null),
                      mainMenuActions({
                        bridge,
                        nav: navActions,
                        manageVaults: () => {
                          openBoard(null);
                          useAppStore.getState().setApp(
                            app === null ? null : { ...app, vault: null },
                          );
                        },
                        exit: () => requestQuit(quitApp),
                      }),
                    ),
                  ]}
                  onClose={(reason) => {
                    setMainMenu(null);
                    // Escape gives the keyboard back to the control that opened the menu.
                    if (reason === "escape") {
                      mainMenuReturnTarget(
                        mainMenu.anchor,
                        (anchor) => anchor instanceof HTMLElement && anchor.isConnected,
                        (id) => document.getElementById(id),
                      )?.focus();
                    }
                  }}
                />
              )}
              {/* An overlay that throws is replaced by a card; the screen keeps working (#1275). */}
              <RegionBoundary region="dialogs">
                {app === null ? null : (
                  <VaultDialogs
                    defaultLocation={app.defaultLocation}
                    actions={{
                      createVault: (name, location, encrypted) =>
                        madeWithin(
                          () =>
                            showVaultFrom(bridge, "app.vault.create", {
                              name,
                              location,
                              ...(encrypted === true ? { encrypted } : {}),
                            }),
                          () => bridge.call("app.state"),
                          (state) => showsVault(state, location, name),
                          (state) => useAppStore.getState().setApp(state),
                        ),
                      openVault: (path) => showVaultFrom(bridge, "app.vault.open", { path }),
                    }}
                  />
                )}
                <Approvals bridge={bridge} />
                <RecoveredNotice />
                <CoreRecovery bridge={bridge} />
                <CrashNotice
                  crash={app?.crash}
                  hasVault={app?.vault !== null && app?.vault !== undefined}
                  log={crashLogOf(bridge)}
                  version={app?.version ?? ""}
                  onSeen={() => runApp("app.crash.seen")}
                />
                <UpdateToast update={app?.update} onRestart={restart} />
                <ReloadToast reloading={reloading} />
                {!details || detailsSource === null ? null : (
                  <BoardDetailsDialog
                    source={detailsSource}
                    explorer={folderDialog ? showInExplorer : null}
                    onClose={() => setDetails(false)}
                  />
                )}
                {!showNotes || notes === null ? null : (
                  <WhatsNewSheet
                    notes={notes}
                    onDone={() => {
                      setNotesOpen(false);
                      runApp("app.whatsnew.seen");
                    }}
                  />
                )}
                {closing === null ? null : (
                  <CloseConfirm
                    warning={closing.warning}
                    onClose={() => {
                      setClosing(null);
                      closing.close();
                    }}
                    onCancel={() => setClosing(null)}
                  />
                )}
                <SkippedToast
                  health={app?.health}
                  onDetails={() => useAppStore.getState().openSettings("vault")}
                />
              </RegionBoundary>
            </div>
          </BoardIslandContext.Provider>
        </ExplorerContext.Provider>
      </SaveChooserContext.Provider>
    </FolderChooserContext.Provider>
  );
}
