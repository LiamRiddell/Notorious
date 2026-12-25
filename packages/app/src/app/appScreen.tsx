/**
 * @module
 *
 * The screen the app shows for its state, the approvals, the language and keys it listens to, and the vault trouble notice.
 */
import { madeWithin, showsVault } from "../vaultMaking.ts";
import { homeCommandActions } from "../homeCommandActions.ts";
import {
  APP_SNAPSHOT,
  BOARD_PREVIEW_QUEUED,
  BOARD_PREVIEW_READ,
  EXPORT_RESULT,
  LINK_OPENED,
  OPEN_SOURCE_NOTICES,
  TREE_CHANGE,
} from "@notorious/protocol";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { firstProjectMaker } from "../firstProject.ts";
import { type Bridge, BridgeError, unlessCoreFailed } from "../bridge.ts";
import { InvalidOperationError } from "@notorious/validation/errors";
import { BoardScreen } from "../boardScreen/boardScreen.tsx";
import { sayRefusal } from "../navigation.ts";
import { useAppStore } from "../store/appStore.ts";
import { useSetupShowing } from "../setupShowing.ts";
import { endOnboarding } from "../onboardingEnd.ts";
import type { AppSnapshot, TreeEntry } from "../types.ts";
import { exportCall } from "../vaultHome/homeHelpers.ts";
import { VaultHome } from "../vaultHome/vaultHome.tsx";
import { OpenVault, Welcome } from "../welcome.tsx";
import { useExplorer } from "../explorer.tsx";
import { Onboarding } from "../onboarding.tsx";
import { createBoardFrom, createBoardFromTemplate, usePendingBoard } from "../newBoards.ts";
import { PendingBoardScreen } from "../pendingBoard.tsx";
import { startingPoint } from "../startingPoints.ts";
import { AgentApproval, sendAnswer } from "../agentApproval.tsx";
import { agentKeyActions, SettingsScreen } from "../settingsScreen.tsx";
import { listenForSettingsKey } from "../keyboard/settingsKeys.ts";
import { listenForPaletteKey } from "../keyboard/paletteKeys.ts";
import {
  EditsWaitingBanner,
  type ReachAction,
  ReachBanner,
  ReachDialog,
  SaveBanner,
} from "../vaultHealth.tsx";
import { applyLanguage, appTranslator, translate, useTranslate } from "../language.ts";
import {
  addSampleProject,
  crashLogOf,
  duplicateBoard,
  madeId,
  shownBoardName,
} from "./appActions.tsx";

/**
 * The screen under the title bar.
 */
export function Screen(
  props: { readonly bridge: Bridge; readonly app: AppSnapshot; readonly board: TreeEntry | null },
): ReactNode {
  const { bridge, app, board } = props;
  const { setApp, setEntries, openBoard, openSettings } = useAppStore.getState();
  const settings = useAppStore((state) => state.settings);
  const pending = usePendingBoard((state) => state.pending);
  // A vault command answers the tree as it now is.
  const tree = useCallback(async (command: string, input: Record<string, unknown>) => {
    const change = await bridge.command(command, input, TREE_CHANGE);
    setEntries(change.entries);
    return change;
  }, [bridge, setEntries]);
  const runApp = async (command: string, input: Record<string, unknown>) =>
    setApp(await bridge.command(command, input, APP_SNAPSHOT));
  // The first run's project, made once however often Continue is pressed (#2297).
  const makeFirstProject = useMemo(() =>
    firstProjectMaker({
      entries: () => useAppStore.getState().app?.entries ?? [],
      makeProject: async (name) => madeId(await tree("vault.project.create", { name })),
      makeBoard: async (parent) =>
        madeId(
          await tree("vault.board.create", {
            name: translate("startingPoints.blank.boardName"),
            parent,
          }),
        ),
    }), [tree]);
  // The first run, with no vault anywhere yet, is onboarding until it is finished or skipped.
  const onboarding = useAppStore((state) => state.onboarding);
  const setup = useSetupShowing();
  const { setOnboarding } = useAppStore.getState();
  if (setup) {
    return (
      <Onboarding
        app={app}
        state={onboarding ?? { step: 1, board: null }}
        actions={{
          move: setOnboarding,
          createVault: async (name, location) => {
            await runApp("app.vault.create", { name, location });
            setOnboarding({ step: 3, board: null });
          },
          openVault: async (path) => {
            await runApp("app.vault.open", { path });
            setOnboarding(null);
          },
          createProject: makeFirstProject,
          finish: (board) => endOnboarding(board),
          setUpAgents: (board) => endOnboarding(board, "agents"),
        }}
      />
    );
  }
  if (app.vault === null) {
    return (
      <Welcome
        app={app}
        actions={{
          createVault: (name, location, encrypted) =>
            madeWithin(
              () =>
                runApp("app.vault.create", {
                  name,
                  location,
                  ...(encrypted === true ? { encrypted } : {}),
                }),
              () => bridge.call("app.state"),
              (state) => showsVault(state, location, name),
              setApp,
            ),
          unlockVault: (vault, key) => runApp("app.vault.unlock", { vault, key }),
          // A vault that does not open shows why on its row in the launcher.
          openVault: (path, expect) =>
            runApp("app.vault.open", expect === undefined ? { path } : { path, expect }).catch(
              async (failure) => {
                // A folder refused by name stays with its dialog; a recent vault that did
                // not open shows why on its row.
                if (failure instanceof BridgeError && failure.problem !== undefined) throw failure;
                const state = await bridge.call("app.state");
                setApp({ ...state, vault: null });
                throw failure;
              },
            ),
          forgetVault: (vault) => runApp("app.vault.forget", { vault }),
          openInWindow: (vault) => runApp("app.vault.open_in_window", { vault }).then(() => {}),
          refresh: async () => setApp(await bridge.call("app.state")),
        }}
      />
    );
  }
  if (settings !== null) {
    return (
      <SettingsScreen
        app={app}
        section={settings}
        actions={{
          setPreference: (name, value) =>
            void runApp("app.preference.set", { name, value }).catch(sayRefusal),
          setPlugin: (name, value) =>
            void runApp("app.plugin.set", { name, value }).catch(sayRefusal),
          agentKeys: agentKeyActions(bridge),
          // A section a plugin draws runs its app commands through this (ADR-0383).
          commands: {
            run: (command, input) => runApp(command, { ...input }),
            ask: (command, input, answer) => bridge.command(command, input, answer),
          },
          setRetention: (retention) => runApp("app.vault.retention", { retention }),
          retryUpdate: () => void runApp("app.update.retry", {}).catch(sayRefusal),
          readNotices: () => bridge.command("app.notices.read", {}, OPEN_SOURCE_NOTICES),
          crashLog: crashLogOf(bridge),
          openLink: async (href) =>
            (await bridge.command("app.link.open", { href }, LINK_OPENED)).shown,
          forgetVault: () => {
            const vault = app.vault;
            if (vault === null) return;
            openSettings(null);
            void runApp("app.vault.forget", { vault: vault.id }).then(
              () => setApp({ ...useAppStore.getState().app ?? app, vault: null }),
              sayRefusal,
            );
          },
          choose: openSettings,
          back: () => openSettings(null),
        }}
      />
    );
  }
  // A board being made shows its empty canvas at once, holding input until it opens (#2053).
  if (pending !== null && pending.board === undefined) {
    return <PendingBoardScreen name={pending.name} />;
  }
  if (board !== null && board.documentId !== null) {
    // The board made loads under its empty canvas, which stays until the board is ready.
    const loading = pending !== null && pending.board === board.documentId;
    return (
      <>
        <BoardScreen
          bridge={bridge}
          board={board.documentId}
          name={shownBoardName(app.entries, board)}
        />
        {loading ? <PendingBoardScreen name={pending.name} covers /> : null}
      </>
    );
  }
  return (
    <VaultHome
      app={app}
      actions={{
        createProject: async (name, look) => {
          const created = (await tree("vault.project.create", { name })).created;
          // A chosen icon is the project's next change, so it can be undone on its own.
          // The project is kept once made: a refused icon is said, never a second project.
          if (
            created !== null && look !== undefined && (look.icon !== null || look.tone !== null)
          ) {
            await tree("vault.entry.look", { entry: created, icon: look.icon, tone: look.tone })
              .catch(sayRefusal);
          }
          return created;
        },
        setLook: async (entry, look) =>
          void await tree("vault.entry.look", { entry, icon: look.icon, tone: look.tone }),
        trySample: () => addSampleProject(bridge, tree),
        duplicate: (entry) => duplicateBoard(bridge, entry),
        openSettings: (section) => openSettings(section),
        exportScope: (scope, format, folder, fileName) => {
          useAppStore.getState().setExportProgress(null);
          useAppStore.getState().setFolderWaiting(false);
          const call = exportCall(scope, format, folder, fileName);
          return call === null
            ? Promise.reject(
              new InvalidOperationError({
                message: "This board has nothing to export yet.",
                part: "page",
              }),
            )
            : bridge.command(call.command, call.input, EXPORT_RESULT);
        },
        createBoard: (project, start) => createBoardFrom(bridge, startingPoint(start), project),
        ...homeCommandActions(bridge, openBoard),
        createBoardFromTemplate: (project, template) =>
          createBoardFromTemplate(bridge, template, project),
        rename: async (entry, name) => void await tree("vault.entry.rename", { entry, name }),
        setStar: async (entry, starred) => void await tree("vault.entry.star", { entry, starred }),
        move: async (entry, parent) => void await tree("vault.entry.move", { entry, parent }),
        remove: async (entry) => (await tree("vault.entry.remove", { entry })).removal ?? null,
        restore: async (removal) => void await tree("vault.entry.restore", { removal }),
        openBoard,
        closeVault: () => setApp({ ...app, vault: null }),
        openVault: (path) => runApp("app.vault.open", { path }),
        // A board's cached picture for its card (#160): the registered read command, as a board
        // opening reads it; a board that has none answers none.
        readPreview: (board, look) =>
          bridge.command("app.board.preview.read", { board, look }, BOARD_PREVIEW_READ),
        // A card that came into view without a picture asks the core to paint one in the
        // background when the app is idle (ADR-0280).
        paintPreview: (board) =>
          bridge.command("app.board.preview.paint", { board }, BOARD_PREVIEW_QUEUED),
      }}
    />
  );
}

/**
 * The first agent waiting to connect, asked over whatever is on screen, with where the person
 * is: the board shown and its project.
 */
export function Approvals(props: { readonly bridge: Bridge }): ReactNode {
  const app = useAppStore((state) => state.app);
  const board = useAppStore((state) => state.board);
  const request = app?.approvals?.[0];
  if (app === null || app.vault === null || request === undefined) return null;
  const project = board === null
    ? null
    : app.entries.find((entry) => entry.kind === "project" && entry.id === board.parent) ?? null;
  return (
    <AgentApproval
      key={request.id}
      request={request}
      place={{ vault: app.vault.name, board, project }}
      onAnswer={(reply) => sendAnswer(props.bridge, request.id, reply)}
    />
  );
}

/**
 * Speaks the language chosen in Settings (#1057): `auto` follows Windows' languages, a code is
 * used when the app has it, and anything else is English. The page's `lang` and `dir` follow, and
 * a language that cannot be loaded leaves English showing.
 */
export function useLanguage(kept: unknown): void {
  useEffect(() => {
    void applyLanguage(kept, appTranslator, document);
  }, [kept]);
}

/**
 * Ctrl+, opens Settings once a vault is open, from anywhere but a text field, an editor, a menu
 * or a dialog.
 */
export function useSettingsKey(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    return listenForSettingsKey(() => useAppStore.getState().openSettings("general"));
  }, [enabled]);
}

/**
 * Ctrl+/ opens the command palette from any screen the board's own keys do not cover (#493): Home,
 * Settings, a board still loading, or a control that has the keyboard. A text field, an editor, a
 * menu or a dialog keeps the key.
 */
export function usePaletteKey(): void {
  useEffect(() => listenForPaletteKey(() => useAppStore.getState().setCommandBar(true)), []);
}

/**
 * What the page shows when the open vault can't save or can't be reached: the banner under
 * the title bar, or the dialog with Locate, Try again and Close vault (app-flows.md, section 14).
 */
export function VaultTrouble(
  props: {
    readonly bridge: Bridge;
    readonly app: AppSnapshot;
    readonly vault: NonNullable<AppSnapshot["vault"]>;
  },
): ReactNode {
  const { bridge, app, vault } = props;
  const [locating, setLocating] = useState(false);
  const say = useTranslate();
  const { setApp } = useAppStore.getState();
  const run = (command: string, input: Record<string, unknown>) =>
    bridge.command(command, input, APP_SNAPSHOT).then(setApp);
  const retry = () =>
    void run("app.vault.save", {}).catch((error) => unlessCoreFailed(error, undefined));
  const explorer = useExplorer();
  // A board on screen stays there read-only, under a banner, rather than behind the dialog (#237).
  const onBoard = useAppStore((state) => (state.board?.documentId ?? null) !== null);
  const reachAction = (action: ReachAction) => {
    if (action === "locate") setLocating(true);
    else if (action === "retry") retry();
    else if (action === "show") explorer?.(vault.path);
    else setApp({ ...app, vault: null });
  };
  if (locating) {
    // Locate opens the same vault at its new place; its unsaved changes are saved there.
    return (
      <OpenVault
        title={say("vaultTrouble.findFolder", { name: vault.name })}
        onOpen={(path) => run("app.vault.open", { path, expect: vault.id })}
        onClose={() => setLocating(false)}
      />
    );
  }
  return (
    <>
      <SaveBanner health={app.health} vault={vault.name} onRetry={retry} />
      <EditsWaitingBanner health={app.health} />
      {onBoard
        ? (
          <ReachBanner
            health={app.health}
            vault={vault.name}
            canShow={explorer !== null}
            onAction={reachAction}
          />
        )
        : (
          <ReachDialog
            health={app.health}
            vault={vault.name}
            canShow={explorer !== null}
            onAction={reachAction}
          />
        )}
    </>
  );
}
