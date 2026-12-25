/**
 * @module
 * The app's screens and dialogs as Storybook stories (issue #35): each drawn from the same
 * components the app renders, with the props a real moment gives them, so `deno task
 * storybook:test` checks each one's accessibility in light and dark and its play function
 * checks what it shows. Screens that need the core are given its answers as props; nothing
 * here talks to a core.
 */
// The main menu's Edit holds the composed plugins' rows (the voting plugin's Dot vote), as the app's.
import "../../../storybook/harness/pluginComposition.ts";
import { NO_AGENT_KEYS } from "../src/agentKeyActions.ts";
import { expectEqual, expectNear, expectTrue } from "../../../storybook/harness/assertions.ts";
import { dialogBodyShowsMore } from "../../../storybook/harness/dialogScrollPlays.ts";
import { waitUntil } from "../../../storybook/harness/editSteps.ts";
import { animationFrames } from "../../../storybook/harness/gestures.ts";
import { withReducedMotion } from "../../../storybook/harness/storyMotion.ts";
import { menuPanels, pressInMenu } from "../../../storybook/harness/menuPlays.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import type { ReactNode } from "react";
import { applyMoreContrast } from "../src/appearancePreferences.ts";
import {
  holdsMoreContrast,
  holdsOnSwitchContrast,
} from "../../../storybook/harness/moreContrastPlays.ts";
import { BridgeError } from "../src/bridge.ts";
import { EXPORT_PROBLEMS } from "@notorious/protocol/exportProblems";
import { AgentApproval } from "../src/agentApproval.tsx";
import { BoardPrompt } from "../src/boardPrompt.tsx";
import { ExportDialog } from "../src/exportDialog.tsx";
import { FolderChooserContext, FolderField, SaveChooserContext } from "../src/folderField.tsx";
import { LaunchScreen } from "../src/launchScreen.tsx";
import { Onboarding } from "../src/onboarding.tsx";
import { SETTINGS_SECTIONS, SettingsScreen, type SettingsSection } from "../src/settingsScreen.tsx";
import {
  EditsWaitingBanner,
  HealthList,
  ReachDialog,
  SaveBanner,
  SkippedToast,
} from "../src/vaultHealth.tsx";
import { ExplorerContext } from "../src/explorer.tsx";
import { CloseConfirm, closeWarning } from "../src/closeConfirm.tsx";
import { CrashNotice } from "../src/crashNotice.tsx";
import { ReloadToast, updateMenuEntries, UpdateToast, WhatsNewSheet } from "../src/whatsNew.tsx";
import type { AppSnapshot, TreeEntry, VaultHealth } from "../src/types.ts";
import { HomeToasts } from "../src/homeToasts.tsx";
import { NameDialog, nameDialogLook } from "../src/vaultHome/nameDialog.tsx";
import { VaultHome } from "../src/vaultHome/vaultHome.tsx";
import { useHomeChoice } from "../src/homeBoards.tsx";
import { useHomeProject } from "../src/homeProject.ts";
import { HOME_DEFAULTS } from "@notorious/protocol";
import type { PreviewPainter, PreviewReader } from "../src/homeCardPreview.tsx";
import { previewChanged } from "../src/previewEvents.ts";
import { Welcome } from "../src/welcome.tsx";
import { rowMenuEntries } from "../src/switcherMenu.tsx";
import { mainMenuEntries } from "../src/mainMenu.ts";
import { PopupMenu } from "../src/overlays.tsx";
import { Nui } from "@notorious/ui/kit";
import { useEffect, useState } from "react";
import { CoreFailure } from "../src/coreFailure.tsx";
import type { CrashLogSource } from "../src/crashFacts.ts";
import { NavNotice } from "../src/navWiring.tsx";
import { sayRefusal } from "../src/navigation.ts";
import { useNavStore } from "../src/navStore.ts";
import { useAppStore } from "../src/store/appStore.ts";
import { HeldFeatures } from "./heldFeatures.tsx";

/**
 * Which screen a story draws.
 */
type Screen =
  | "welcome"
  | "launcher"
  | "launcher-windows"
  | "home-empty"
  | "project-empty"
  | "project"
  | "project-working"
  | "project-starred"
  | "project-previews"
  | "project-previews-background"
  | "project-previews-loading"
  | "project-previews-failed"
  | "new-project"
  | "onboarding-vault"
  | "onboarding-agents"
  | "onboarding-agents-unavailable"
  | "onboarding-agents-moved"
  | "app-data-lost"
  | "crash"
  | "whats-new"
  | "update-ready"
  | "update-download"
  | "page-reload"
  | "home-toasts"
  | "toast-under-dialog"
  | "update-failed"
  | "launch"
  | "prompt"
  | "prompt-wheel"
  | "folder-field"
  | "export"
  | "switcher-menu"
  | "main-menu"
  | "main-menu-update"
  | "export-project"
  | "export-markdown"
  | "export-markdown-selection"
  | "export-picture"
  | "export-picture-short"
  | "export-jpg"
  | "export-svg"
  | "export-frame"
  | "export-cancel"
  | "export-pdf"
  | "export-progress"
  | "export-no-space"
  | "approval"
  | "approval-expired"
  | "approval-wider"
  | "approval-double"
  | "core-failure"
  | "refusal-on-home"
  | "disk-full"
  | "edits-waiting"
  | "recovered"
  | "unreachable"
  | "close-confirm"
  | "denied"
  | "settings-vault-refused"
  | "settings-numbers-on"
  | "settings-numbers-held"
  | "settings-privacy-on"
  | "settings-appearance-contrast-on"
  | "settings-updates-off"
  | "settings-escape"
  | "settings-find"
  | "project-changing"
  | "settings-agents-unavailable"
  | "settings-agents-moved"
  | "settings-about-open-source"
  | "crash-logged"
  | "crash-restarted"
  | `settings-${SettingsSection}`;

/**
 * The Settings section a settings screen shows, General when the name is none of them.
 */
function settingsSection(screen: Screen): SettingsSection {
  return SETTINGS_SECTIONS.find((section) => screen === `settings-${section.id}`)?.id ?? "general";
}

/**
 * A story's arguments: the screen.
 */
interface ScreenArgs {
  readonly screen: Screen;
  /**
   * Whether the More contrast setting is on while the screen shows (#2964): the page's contrast
   * policy is told, and told off again when the story goes.
   */
  readonly moreContrast?: boolean;
}

/**
 * A newer release the update check found, downloaded from its page (#1203, ADR-0313).
 */
const RELEASE_FOUND = {
  state: "ready",
  version: "0.12.0",
  page: "https://github.com/LiamRiddell/Notorious/releases/tag/v0.12.0",
} as const;

/**
 * The folder the folder field and the export dialog start with.
 */
const DOCUMENTS = "C:\\Users\\Sam\\Documents";

/**
 * A vault whose drive is full, and one that opened with two files skipped (#241).
 */
const DISK_FULL: VaultHealth = {
  saveProblem: "There is not enough space on the disk. (os error 112)",
  diskFull: true,
  skipped: [],
  reach: "ok",
};

/**
 * A vault whose last edits before a crash wait in a file another program holds (#4342).
 */
const EDITS_WAITING: VaultHealth = {
  saveProblem: null,
  diskFull: false,
  skipped: [],
  reach: "ok",
  journalUnread: true,
};

/**
 * A vault whose drive went away while open, and one Windows stopped letting the app write to.
 */
const MOVED: VaultHealth = {
  saveProblem: null,
  diskFull: false,
  skipped: [],
  reach: "moved",
};
const DENIED: VaultHealth = { ...MOVED, reach: "denied" };
const RECOVERED: VaultHealth = {
  saveProblem: null,
  diskFull: false,
  skipped: [
    { path: "docs/01JAPAN/changes/01LAPTOP/000004.chg", problem: "truncated" },
    {
      path: "docs/01JAPAN/changes/01PHONE/000002.chg",
      problem: "hash_mismatch",
    },
  ],
  reach: "ok",
};

const idle = () => Promise.resolve();

/**
 * The navigation commands the main menu's rows asked for, in order (#1213).
 */
const NAVIGATED: string[] = [];

/**
 * What the board was asked to do by each wheel the prompt box handed it: zoom or scroll.
 */
const BOARD_WHEELS: string[] = [];

/**
 * Stands in for the board's surface listener: each wheel over `element` is the board's.
 */
function boardWheel(element: HTMLElement): () => void {
  const onWheel = (event: WheelEvent) => {
    event.preventDefault();
    BOARD_WHEELS.push(event.ctrlKey ? "zoom" : "scroll");
  };
  element.addEventListener("wheel", onWheel, { passive: false });
  return () => element.removeEventListener("wheel", onWheel);
}

/**
 * Turns a wheel over `target`, as a mouse does, and lets the page settle.
 */
async function turnWheel(target: Element, ctrlKey: boolean): Promise<void> {
  target.dispatchEvent(
    new WheelEvent("wheel", {
      deltaY: 100,
      ctrlKey,
      bubbles: true,
      cancelable: true,
    }),
  );
  await new Promise((resolve) => setTimeout(resolve, 20));
}
const nothing = () => {};

const PROJECT: TreeEntry = {
  id: "1@1",
  kind: "project",
  name: "Japan trip 2027",
  parent: null,
  index: 0,
  documentId: null,
};
/**
 * The board's document id, which the summaries and the working list are keyed by.
 */
const BOARD_ID = "01JB8Q00000000000000000BRD";

const BOARD: TreeEntry = {
  id: "2@1",
  kind: "board",
  name: "Trip budget",
  parent: "1@1",
  index: 0,
  documentId: BOARD_ID,
};

/**
 * The crash log About's Crash reports row reads (#1272): three reports kept, none since the last
 * seen, and a Clear that empties it.
 */
const STORY_CRASH_LOG = {
  read: () => Promise.resolve({ entries: [], unseen: 0, total: 3 }),
  clear: () => Promise.resolve({ entries: [], unseen: 0, total: 0 }),
};

/**
 * The crash log after a session that ended uncleanly (#1272): that end, the second today.
 */
const STORY_ENDED_LOG: CrashLogSource = {
  read: () =>
    Promise.resolve({
      entries: [{
        id: "20261006T091500000Z-core-k3j9x0qa",
        at: "2026-10-06T09:15:00.000Z",
        version: "0.3.0",
        part: "process",
        code: "process.ended",
        did: "none",
        often: { today: 2, week: 2, month: 2 },
        technical: "process.ended (process, fatal); did: none\n" +
          "NotoriousError: the last session ended without a clean exit",
      }],
      unseen: 1,
      total: 2,
    }),
};

/**
 * The crash log after Windows started Notorious again (#1276): that end, recorded as restarted.
 */
const STORY_RESTARTED_LOG: CrashLogSource = {
  read: () =>
    Promise.resolve({
      entries: [{
        id: "20261030T110200000Z-core-r7e5t0aa",
        at: "2026-10-30T11:02:00.000Z",
        version: "0.8.0",
        part: "process",
        code: "process.ended",
        did: "restart-app",
        often: { today: 1, week: 1, month: 1 },
        technical: "process.ended (process, fatal); did: restart-app\n" +
          "NotoriousError: the last session crashed or stopped responding, and Windows started " +
          "Notorious again",
      }],
      unseen: 1,
      total: 1,
    }),
};

/**
 * When the crash notice story told the core the crash was seen.
 */
const STORY_SEEN: number[] = [];

/**
 * How many times the crash notice story said the crash was seen.
 */
function seenCount(): number {
  return STORY_SEEN.length;
}

/**
 * The license and the notices the open source stories show, cut short.
 */
const STORY_OPEN_SOURCE = {
  license: "GNU AFFERO GENERAL PUBLIC LICENSE\nVersion 3, 19 November 2007",
  notices: "# Third-party notices\n\n## Packages\n\n### npm:react@19.2.0\n\n- License: MIT\n" +
    "- Copyright (c) Meta Platforms, Inc. and affiliates.",
};

const APP: AppSnapshot = {
  vault: {
    id: "01JB8Q00000000000000000VLT",
    name: "My vault",
    path: "C:\\Users\\Sam\\Documents\\Notorious\\My vault",
  },
  entries: [PROJECT, BOARD],
  recent: [],
  defaultLocation: "C:\\Users\\Sam\\Documents\\Notorious",
  person: "Sam",
  summaries: { [BOARD_ID]: { blocks: 6, notes: 3, editedAt: null } },
  agentEndpoint: "http://127.0.0.1:47321/mcp",
  preferences: { launch: "last", theme: "system" },

  version: "0.3.0",
};

/**
 * A vault found where onboarding puts the first one, after the app data folder was lost.
 */
const LOST_VAULT = "C:\\Users\\Sam\\Documents\\Notorious\\My vault";

/**
 * Release notes as What's new shows them.
 */
const STORY_NOTES = {
  version: "0.12.0",
  sections: [
    {
      title: "Added",
      items: [
        "Notorious keeps running in the tray when its window closes, so agents keep working.",
        "Show in File Explorer opens Explorer with the item selected.",
      ],
    },
    {
      title: "Fixed",
      items: ["Nothing you were told was saved is lost when a part restarts."],
    },
  ],
};

const RECENT = [
  {
    id: "a",
    name: "My vault",
    path: "C:\\Vaults\\My vault",
    lastOpened: "2026-10-06T10:00:00Z",
  },
  {
    id: "b",
    name: "Archive 2025",
    path: "D:\\Archive 2025",
    lastOpened: "2026-09-01T10:00:00Z",
    status: "missing" as const,
  },
];

/**
 * A third recent vault that opens, beside the one another window holds (#246).
 */
const WINDOWS_VAULT = {
  id: "c",
  name: "Client work",
  path: "C:\\Vaults\\Client work",
  lastOpened: "2026-10-05T10:00:00Z",
};

const HOME_ACTIONS = {
  createProject: () => Promise.resolve(null),
  trySample: () => Promise.resolve(null),
  createBoard: idle,
  rename: idle,
  remove: () => Promise.resolve(null),
  restore: idle,
  openBoard: nothing,
  closeVault: nothing,
};

/**
 * A project with a starred board, and a second project to move boards into (#276).
 */
const STARRED: TreeEntry = {
  id: "3@1",
  kind: "board",
  name: "Packing list",
  parent: "1@1",
  index: 1,
  documentId: "01JB8Q00000000000000000PCK",
  starred: true,
};
const WORK: TreeEntry = { ...PROJECT, id: "4@1", name: "Work", index: 1 };
/**
 * A second starred board whose name is 16 letters long, the most a starred card in a row of the
 * project home at 1280 wide shows whole (#1190).
 */
const LONG_STARRED: TreeEntry = {
  ...STARRED,
  id: "6@1",
  name: "Weekend in Osaka",
  index: 3,
  documentId: "01JB8Q00000000000000000OSK",
};

/**
 * A board whose cached picture cannot be read (the vault folder was moved): its card keeps the
 * miniature, as one with no picture does.
 */
const UNREADABLE: TreeEntry = {
  id: "5@1",
  kind: "board",
  name: "Old sketches",
  parent: "1@1",
  index: 2,
  documentId: "01JB8Q00000000000000000OLD",
};

/**
 * A stand-in for a board's painted picture, as the base64 of a PNG made on the page: five tiles
 * on a clear ground, the board's canvas showing through.
 */
function paintedPicture(): string {
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 384;
  const context = canvas.getContext("2d");
  const tiles: [string, number, number, number, number][] = [
    ["#f2c94c", 40, 40, 180, 110],
    ["#56ccf2", 260, 60, 150, 90],
    ["#6fcf97", 450, 40, 150, 110],
    ["#bb6bd9", 80, 210, 240, 130],
    ["#eb5757", 380, 220, 200, 120],
  ];
  for (const [color, x, y, width, height] of tiles) {
    if (context === null) break;
    context.fillStyle = color;
    context.fillRect(x, y, width, height);
  }
  return canvas.toDataURL("image/png").split(",")[1] ?? "";
}

/**
 * Reads a board's cached picture as the core answers: a picture for the trip budget, none for the
 * packing list, and a refusal for the old sketches.
 */
const pictureFor: PreviewReader = (board, look) => {
  if (board === BOARD_ID) {
    return Promise.resolve({
      preview: {
        look,
        seq: 1,
        area: { x: 0, y: 0, w: 1280, h: 768 },
        width: 640,
        height: 384,
        data: paintedPicture(),
      },
    });
  }
  if (board === UNREADABLE.documentId) {
    return Promise.reject(new BridgeError("The vault was moved"));
  }
  return Promise.resolve({ preview: null });
};

/**
 * A reader and a painter for a vault whose packing list has no picture until the core paints one
 * in the background (#160, ADR-0280): asking for it starts the paint, and a moment later the core
 * says the board has a picture, as a `vault.preview` event does.
 */
function backgroundPictures(): { read: PreviewReader; paint: PreviewPainter } {
  let painted = false;
  return {
    read: (board, look) =>
      painted && board === STARRED.documentId
        ? pictureFor(BOARD_ID, look)
        : pictureFor(board, look),
    paint: (board) => {
      setTimeout(() => {
        painted = true;
        previewChanged(board);
      }, 250);
      return Promise.resolve({ queued: true });
    },
  };
}

const STARRED_ACTIONS = {
  ...HOME_ACTIONS,
  setStar: idle,
  move: idle,
  exportScope: () => Promise.resolve({ written: ["Packing list.canvas"], folder: DOCUMENTS }),
};

const WELCOME_ACTIONS = {
  createVault: idle,
  openVault: idle,
  forgetVault: idle,
  refresh: idle,
};

/**
 * The welcome screens, Home and the dialogs over them.
 */
function homeScreens(screen: Screen): ReactNode | undefined {
  switch (screen) {
    case "welcome":
      return (
        <Welcome
          app={{ ...APP, vault: null }}
          actions={WELCOME_ACTIONS}
        />
      );
    case "launcher":
      return (
        <Welcome
          app={{ ...APP, vault: null, recent: RECENT }}
          actions={WELCOME_ACTIONS}
        />
      );
    case "launcher-windows":
      return (
        <Welcome
          app={{
            ...APP,
            vault: null,
            recent: [...RECENT, WINDOWS_VAULT],
            windows: { canOpen: true, elsewhere: ["a"] },
          }}
          actions={{ ...WELCOME_ACTIONS, openInWindow: idle }}
        />
      );
    case "home-empty":
      return <VaultHome app={{ ...APP, entries: [] }} actions={HOME_ACTIONS} />;
    case "project-empty":
      return (
        <VaultHome
          app={{ ...APP, entries: [PROJECT] }}
          actions={HOME_ACTIONS}
        />
      );
    case "project":
      return <VaultHome app={APP} actions={HOME_ACTIONS} />;
    case "project-starred":
      return (
        <VaultHome
          app={{ ...APP, entries: [PROJECT, WORK, BOARD, STARRED, LONG_STARRED] }}
          actions={STARRED_ACTIONS}
        />
      );
    case "project-changing":
      return <HomeChanging />;
    case "project-previews":
      return (
        <VaultHome
          app={{ ...APP, entries: [PROJECT, BOARD, STARRED, UNREADABLE] }}
          actions={{ ...HOME_ACTIONS, readPreview: pictureFor }}
        />
      );
    case "project-previews-background":
      return <BackgroundPreviewsHome />;
    case "project-previews-loading":
      // A core that has not answered: the cards hold their pictures' places (ADR-0567).
      return (
        <VaultHome
          app={{ ...APP, entries: [PROJECT, BOARD, STARRED] }}
          actions={{ ...HOME_ACTIONS, readPreview: () => new Promise(() => {}) }}
        />
      );
    case "project-previews-failed":
      // A core that cannot be reached: no picture, and still no made-up board.
      return (
        <VaultHome
          app={{ ...APP, entries: [PROJECT, BOARD, STARRED] }}
          actions={{
            ...HOME_ACTIONS,
            readPreview: () => Promise.reject(new BridgeError("the core is out of reach")),
          }}
        />
      );
    case "project-working":
      return (
        <VaultHome
          app={{
            ...APP,
            working: [BOARD_ID],
            summaries: {
              [BOARD_ID]: {
                blocks: 6,
                notes: 3,
                editedAt: null,
                tiles: [
                  { x: 0, y: 0, w: 55, h: 60, tone: "blue" },
                  { x: 60, y: 5, w: 35, h: 25, tone: "amber" },
                  { x: 60, y: 40, w: 40, h: 30, tone: "neutral" },
                ],
              },
            },
          }}
          actions={HOME_ACTIONS}
        />
      );
    case "new-project":
      return (
        <NameDialog
          {...nameDialogLook({ kind: "project", name: "Japan trip 2027" }, [
            PROJECT,
          ])}
          onClose={nothing}
          onDone={idle}
        />
      );
    case "onboarding-vault":
    case "onboarding-agents":
    case "onboarding-agents-unavailable":
    case "onboarding-agents-moved":
    case "app-data-lost":
      return (
        <Onboarding
          app={onboardingApp(screen)}
          state={{ step: onboardingStep(screen), board: null }}
          actions={{
            createVault: idle,
            openVault: idle,
            createProject: () => Promise.resolve(null),
            move: nothing,
            finish: nothing,
            setUpAgents: nothing,
          }}
        />
      );
    default:
      return undefined;
  }
}

/**
 * The title bar's board switcher with its row menus (issue #31): a row's More button opens the
 * menu a board card has on Home, less Export.
 */
function SwitcherWithMenu(): ReactNode {
  const [open, setOpen] = useState<
    { board: string; anchor: HTMLElement | { x: number; y: number } } | null
  >({
    board: BOARD.id,
    anchor: { x: 320, y: 120 },
  });
  const entry = open === null ? undefined : [BOARD, STARRED].find((item) => item.id === open.board);
  const handlers = {
    entries: [PROJECT, WORK, BOARD, STARRED],
    shown: BOARD.id,
    open: nothing,
    renameShown: nothing,
    duplicate: idle,
    rename: nothing,
    tree: nothing,
  };
  return (
    <div style={{ width: 360, padding: 16 }}>
      <Nui.BoardSwitcherList
        query=""
        project={{
          name: PROJECT.name,
          boards: [{ id: BOARD.id, title: BOARD.name }, {
            id: STARRED.id,
            title: STARRED.name,
          }],
        }}
        onAction={nothing}
        onRowMenu={(board, anchor) => setOpen({ board, anchor })}
        {...(open === null ? {} : { rowMenuOpen: open.board })}
      />
      {open === null || entry === undefined ? null : (
        <PopupMenu
          label={entry.name}
          entries={rowMenuEntries(entry, handlers)}
          {...("nodeType" in open.anchor
            ? {
              at: { x: 0, y: 0 },
              anchor: open.anchor,
              placement: "bottom-end" as const,
            }
            : { at: open.anchor })}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}

/**
 * What the core sends when another program holds the usual port and the endpoint fell back to
 * the next free one (ADR-0684).
 */
const MOVED_ENDPOINT = {
  agentEndpoint: "http://127.0.0.1:47330/mcp",
  agentEndpointMoved: true,
} as const;

/**
 * The app an onboarding story is given: a lost vault, no agent address, or neither.
 */
function onboardingApp(screen: Screen): AppSnapshot {
  if (screen === "app-data-lost") return { ...APP, lostVault: LOST_VAULT };
  if (screen === "onboarding-agents-moved") return { ...APP, ...MOVED_ENDPOINT };
  return screen === "onboarding-agents-unavailable" ? { ...APP, agentEndpoint: null } : APP;
}

/**
 * The onboarding step a story opens on: Get started after lost app data, the agents step, or
 * the vault.
 */
function onboardingStep(screen: Screen): 1 | 2 | 4 {
  if (screen === "app-data-lost") return 1;
  const agents = screen === "onboarding-agents-unavailable" || screen === "onboarding-agents" ||
    screen === "onboarding-agents-moved";
  return agents ? 4 : 2;
}

/**
 * The board's empty state, the dialogs, and the launch screen.
 */
function otherScreens(screen: Screen): ReactNode {
  const place = { vault: "My vault", board: BOARD, project: PROJECT };
  switch (screen) {
    case "launch":
      return <LaunchScreen vault="My vault" slowAfterMs={0} />;
    case "prompt":
      return (
        <div className="nui-canvas relative h-full">
          <BoardPrompt
            autoFocus={false}
            onClose={nothing}
            actions={{
              addNote: nothing,
              ask: nothing,
              add: nothing,
              addStart: nothing,
              make: nothing,
            }}
          />
        </div>
      );
    case "prompt-wheel":
      return (
        <div className="nui-canvas relative h-full">
          <BoardPrompt
            autoFocus={false}
            onClose={nothing}
            actions={{
              addNote: nothing,
              ask: nothing,
              add: nothing,
              addStart: nothing,
              make: nothing,
            }}
            listenToSurface={boardWheel}
          />
        </div>
      );
    case "folder-field":
      return (
        <FolderChooserContext.Provider value={() => Promise.resolve(null)}>
          <div className="p-6">
            <label htmlFor="story-folder" className="text-label">Folder</label>
            <FolderField
              id="story-folder"
              value={DOCUMENTS}
              dialogTitle="Choose where to export Trip budget"
              onChange={nothing}
            />
          </div>
        </FolderChooserContext.Provider>
      );
    case "switcher-menu":
      return <SwitcherWithMenu />;
    case "main-menu":
    case "main-menu-update":
      return (
        <PopupMenu
          at={{ x: 8, y: 48 }}
          label="Main menu"
          entries={[
            ...(screen === "main-menu-update"
              ? updateMenuEntries(RELEASE_FOUND, STORY_NOTES, {
                restart: nothing,
                whatsNew: nothing,
              })
              : []),
            ...mainMenuEntries(
              {
                vault: true,
                board: true,
                gridVisible: true,
                minimapVisible: false,
              },
              {
                run: nothing,
                settings: nothing,
                navigate: (command) => NAVIGATED.push(command),
                manageVaults: nothing,
                preference: () => {},
                exit: nothing,
              },
            ),
          ]}
          onClose={nothing}
        />
      );
    case "export":
      // One board as JSON Canvas is one file, chosen in Windows' save dialog behind Browse.
      return (
        <SaveChooserContext.Provider value={() => Promise.resolve(null)}>
          <ExportDialog
            name="Trip budget"
            folder={DOCUMENTS}
            oneFile
            onExport={() => Promise.resolve({ folder: "C:\\", written: [] })}
            onDone={nothing}
            onClose={nothing}
          />
        </SaveChooserContext.Provider>
      );
    case "export-picture":
      // The board on screen with three blocks selected: a picture of the selection, with its size.
      return (
        <SaveChooserContext.Provider value={() => Promise.resolve(null)}>
          <ExportDialog
            name="Trip budget"
            folder={DOCUMENTS}
            oneFile
            picture={{ selected: 3, bounds: () => ({ x: 0, y: 0, w: 1_104, h: 564 }) }}
            initialFormat="png"
            onExport={() => Promise.resolve({ folder: "C:\\", written: [] })}
            onDone={nothing}
            onClose={nothing}
          />
        </SaveChooserContext.Provider>
      );
    case "export-picture-short":
      // The same dialog in a window 600 high, as a laptop with a bar of panels has: it scrolls,
      // its body says so, and the footer stays reachable. A dialog covers the whole window
      // (ADR-0690), and `contain: layout` makes this box the window of what is fixed inside it.
      return (
        <div className="h-[600px] overflow-hidden contain-layout" data-short-window="">
          <SaveChooserContext.Provider value={() => Promise.resolve(null)}>
            <ExportDialog
              name="Trip budget"
              folder={DOCUMENTS}
              oneFile
              picture={{ selected: 3, bounds: () => ({ x: 0, y: 0, w: 1_104, h: 564 }) }}
              initialFormat="png"
              onExport={() => Promise.resolve({ folder: "C:\\", written: [] })}
              onDone={nothing}
              onClose={nothing}
            />
          </SaveChooserContext.Provider>
        </div>
      );
    case "export-jpg":
      // A JPG keeps no transparency: Transparent is held back and the reason is beside it.
      return (
        <SaveChooserContext.Provider value={() => Promise.resolve(null)}>
          <ExportDialog
            name="Trip budget"
            folder={DOCUMENTS}
            oneFile
            picture={{ selected: 0, bounds: () => ({ x: 0, y: 0, w: 1_104, h: 564 }) }}
            initialFormat="jpg"
            onExport={() => Promise.resolve({ folder: "C:\\", written: [] })}
            onDone={nothing}
            onClose={nothing}
          />
        </SaveChooserContext.Provider>
      );
    case "export-svg":
      // The board's own SVG: no scale, a vector picture of the area's size.
      return (
        <SaveChooserContext.Provider value={() => Promise.resolve(null)}>
          <ExportDialog
            name="Trip budget"
            folder={DOCUMENTS}
            oneFile
            picture={{ selected: 0, bounds: () => ({ x: 0, y: 0, w: 1_104, h: 564 }) }}
            initialFormat="boardsvg"
            onExport={() => Promise.resolve({ folder: "C:\\", written: [] })}
            onDone={nothing}
            onClose={nothing}
          />
        </SaveChooserContext.Provider>
      );
    case "export-frame":
      // A board with frames and a way to draw an area: every part of the board is offered.
      return (
        <SaveChooserContext.Provider value={() => Promise.resolve(null)}>
          <ExportDialog
            name="Trip budget"
            folder={DOCUMENTS}
            oneFile
            vaultBackup
            diagrams={2}
            picture={{
              selected: 2,
              frames: [
                { id: "f1", name: "Day one", depth: 0 },
                { id: "f2", name: "Day two", depth: 0 },
              ],
              draw: () => Promise.resolve({ x: 40, y: 60, w: 640, h: 360 }),
              bounds: () => ({ x: 0, y: 0, w: 1_104, h: 564 }),
            }}
            initialFormat="png"
            onExport={() => Promise.resolve({ folder: "C:\\", written: [] })}
            onDone={nothing}
            onClose={nothing}
          />
        </SaveChooserContext.Provider>
      );
    case "export-cancel":
      // An export that runs long: it shows progress in place with Cancel, and Cancel stops it.
      return <CancelableExport />;
    case "export-pdf":
      // The board on screen with two frames selected: PDF document, a page for each (#236).
      return (
        <SaveChooserContext.Provider value={() => Promise.resolve(null)}>
          <ExportDialog
            name="Trip budget"
            folder={DOCUMENTS}
            oneFile
            picture={{ selected: 2 }}
            initialFormat="pdf"
            onExport={() => Promise.resolve({ folder: "C:\\", written: [] })}
            onDone={nothing}
            onClose={nothing}
          />
        </SaveChooserContext.Provider>
      );
    case "export-progress":
      // A whole project's export under way: the bar shows how far it has got.
      return (
        <ExportDialog
          name="Japan trip 2027"
          folder={DOCUMENTS}
          progress={{ written: 40, total: 120 }}
          onExport={() => new Promise(() => {})}
          onDone={nothing}
          onClose={nothing}
        />
      );
    case "export-no-space":
      // A whole vault's export the drive will not hold: refused before anything is written, in
      // the dialog, with both sizes (#1381).
      return (
        <FolderChooserContext.Provider value={() => Promise.resolve(null)}>
          <ExportDialog
            name="My vault"
            folder={DOCUMENTS}
            onExport={() =>
              Promise.reject(
                new BridgeError(
                  NO_SPACE_REFUSAL,
                  EXPORT_PROBLEMS.noSpace,
                  undefined,
                  NO_SPACE_FACTS,
                ),
              )}
            onDone={nothing}
            onClose={nothing}
          />
        </FolderChooserContext.Provider>
      );
    case "export-markdown":
      // A board's Markdown export offers Keep colors, off to begin with (#1743).
      return (
        <FolderChooserContext.Provider value={() => Promise.resolve(null)}>
          <ExportDialog
            name="Japan trip 2027"
            folder={DOCUMENTS}
            initialFormat="markdown"
            onExport={() => Promise.resolve({ folder: "C:\\", written: [] })}
            onDone={nothing}
            onClose={nothing}
          />
        </FolderChooserContext.Provider>
      );
    case "export-markdown-selection":
      // Three blocks selected: Markdown of the selection, offered beside the whole board (#2612).
      return (
        <FolderChooserContext.Provider value={() => Promise.resolve(null)}>
          <ExportDialog
            name="Japan trip 2027"
            folder={DOCUMENTS}
            picture={{ selected: 3 }}
            initialFormat="markdown"
            onExport={() => Promise.resolve({ folder: "C:\\", written: [] })}
            onDone={nothing}
            onClose={nothing}
          />
        </FolderChooserContext.Provider>
      );
    case "export-project":
      return (
        <FolderChooserContext.Provider value={() => Promise.resolve(null)}>
          <ExportDialog
            name="Japan trip 2027"
            folder={DOCUMENTS}
            onExport={() => Promise.resolve({ folder: "C:\\", written: [] })}
            onDone={nothing}
            onClose={nothing}
          />
        </FolderChooserContext.Provider>
      );
    case "disk-full":
      return <SaveBanner health={DISK_FULL} vault="My vault" onRetry={nothing} />;
    case "edits-waiting":
      return <EditsWaitingBanner health={EDITS_WAITING} />;
    case "crash":
      return (
        <CrashNotice
          crash={{ startedAt: "2026-10-06T09:00:00.000Z" }}
          version="0.3.0"
        />
      );
    case "crash-logged":
      return (
        <CrashNotice
          crash={{ startedAt: "2026-10-06T09:00:00.000Z" }}
          version="0.3.0"
          log={STORY_ENDED_LOG}
          onSeen={() => STORY_SEEN.push(Date.now())}
        />
      );
    case "crash-restarted":
      return (
        <CrashNotice
          crash={{ startedAt: "2026-10-30T11:00:00.000Z", restarted: true }}
          version="0.8.0"
          log={STORY_RESTARTED_LOG}
          onSeen={() => STORY_SEEN.push(Date.now())}
        />
      );
    case "whats-new":
      return <WhatsNewSheet notes={STORY_NOTES} onDone={nothing} />;
    case "update-ready":
      return (
        <UpdateToast
          update={{ state: "ready", version: "0.12.0" }}
          onRestart={nothing}
        />
      );
    case "update-download":
      // The update check found a newer release: it is downloaded from its page (#1203).
      return <UpdateToast update={RELEASE_FOUND} onRestart={nothing} />;
    case "page-reload":
      return <ReloadToast reloading />;
    case "home-toasts":
      // An export finished and then a board was deleted: both toasts, stacked (#466).
      return (
        <div className="relative h-full">
          <div className="nui-page__toasts">
            <HomeToasts
              shelved={false}
              exported={{ summary: "Exported Trip budget", folder: DOCUMENTS }}
              showFolder={nothing}
              dismissExported={nothing}
              deleted="Packing list"
              undo={nothing}
              dismissDeleted={nothing}
            />
          </div>
        </div>
      );
    case "toast-under-dialog":
      // An update is ready while What's new is open: the toast waits for the sheet (#483).
      return (
        <>
          <UpdateToast
            update={{ state: "ready", version: "0.12.0" }}
            onRestart={nothing}
          />
          <WhatsNewSheet notes={STORY_NOTES} onDone={nothing} />
        </>
      );
    case "update-failed":
      return (
        <SettingsScreen
          app={{
            ...APP,
            update: {
              state: "failed",
              version: "0.12.0",
              reason: "The download was cut short. Notorious tries again at the next check.",
            },
          }}
          section="about"
          actions={{
            setPreference: nothing,
            agentKeys: NO_AGENT_KEYS,
            forgetVault: nothing,
            setRetention: idle,
            choose: nothing,
            back: nothing,
            retryUpdate: nothing,
          }}
        />
      );
    case "close-confirm":
      return (
        <CloseConfirm
          warning={closeWarning(
            { unsaved: true, agents: ["Research agent"] },
            "My vault",
          ) ??
            { title: "", description: "" }}
          onClose={nothing}
          onCancel={nothing}
        />
      );
    case "unreachable":
    case "denied":
      return (
        <ReachDialog
          health={screen === "unreachable" ? MOVED : DENIED}
          vault="My vault"
          onAction={nothing}
        />
      );
    case "recovered":
      return (
        <div className="p-6">
          <HealthList
            health={RECOVERED}
            vault="My vault"
            path="C:\Vaults\My vault"
          />
          <SkippedToast health={RECOVERED} onDetails={nothing} />
        </div>
      );
    case "approval":
    case "approval-expired":
    case "approval-wider":
      return (
        <AgentApproval
          request={{
            id: "r1",
            name: "Research agent",
            status: screen === "approval-expired" ? "expired" : "waiting",
            ...(screen === "approval-wider"
              ? {
                wider: {
                  has: "board" as const,
                  reason: "To file the packing list in Japan.",
                },
              }
              : {}),
          }}
          place={place}
          onAnswer={nothing}
        />
      );
    case "settings-numbers-on":
      return (
        <SettingsScreen
          app={{
            ...APP,
            preferences: {
              launch: "last",
              theme: "system",
              exchangeRates: "on",
            },
            exchangeRates: {
              day: "2026-10-06",
              checked: "2026-10-07T08:30:00.000Z",
              problem: "The rates service did not answer.",
            },
          }}
          section="numbers"
          actions={{
            setPreference: nothing,
            agentKeys: NO_AGENT_KEYS,
            forgetVault: nothing,
            setRetention: idle,
            choose: nothing,
            back: nothing,
          }}
        />
      );
    case "settings-numbers-held":
      // Numbers is held for the MVP: asking for its section opens General and the sidebar lists
      // no Numbers.
      return (
        <HeldFeatures publicBuild>
          <SettingsScreen
            app={APP}
            section="numbers"
            actions={{
              setPreference: nothing,
              agentKeys: NO_AGENT_KEYS,
              forgetVault: nothing,
              setRetention: idle,
              choose: nothing,
              back: nothing,
            }}
          />
        </HeldFeatures>
      );
    case "settings-updates-off":
      return (
        <SettingsScreen
          app={{ ...APP, preferences: { launch: "last", theme: "system", updates: "off" } }}
          section="privacy"
          actions={{
            setPreference: nothing,
            agentKeys: NO_AGENT_KEYS,
            forgetVault: nothing,
            setRetention: idle,
            choose: nothing,
            back: nothing,
          }}
        />
      );
    case "settings-appearance-contrast-on":
      // A device that kept More contrast and Precise selection on: the rows, their words, the
      // switches and the page's mark all say on.
      return (
        <SettingsScreen
          app={{
            ...APP,
            preferences: { launch: "last", theme: "system", contrast: "on", precise: "on" },
          }}
          section="appearance"
          actions={{
            setPreference: nothing,
            agentKeys: NO_AGENT_KEYS,
            forgetVault: nothing,
            setRetention: idle,
            choose: nothing,
            back: nothing,
          }}
        />
      );
    case "settings-privacy-on":
      return (
        <SettingsScreen
          app={{
            ...APP,
            preferences: { launch: "last", theme: "system", linkPreviews: "on" },
          }}
          section="privacy"
          actions={{
            setPreference: nothing,
            agentKeys: NO_AGENT_KEYS,
            forgetVault: nothing,
            setRetention: idle,
            choose: nothing,
            back: nothing,
          }}
        />
      );
    case "settings-agents-moved":
      return (
        <SettingsScreen
          app={{ ...APP, ...MOVED_ENDPOINT }}
          section="agents"
          actions={{
            setPreference: nothing,
            agentKeys: NO_AGENT_KEYS,
            forgetVault: nothing,
            setRetention: idle,
            choose: nothing,
            back: nothing,
          }}
        />
      );
    case "settings-agents-unavailable":
      return (
        <SettingsScreen
          app={{ ...APP, agentEndpoint: null }}
          section="agents"
          actions={{
            setPreference: nothing,
            agentKeys: NO_AGENT_KEYS,
            forgetVault: nothing,
            setRetention: idle,
            choose: nothing,
            back: nothing,
          }}
        />
      );
    case "settings-about-open-source":
      return (
        <SettingsScreen
          app={APP}
          section="about"
          actions={{
            setPreference: nothing,
            agentKeys: NO_AGENT_KEYS,
            forgetVault: nothing,
            setRetention: idle,
            choose: nothing,
            back: nothing,
            readNotices: () => Promise.resolve(STORY_OPEN_SOURCE),
            // The story has no browser to open, so it shows what About says then.
            openLink: () => Promise.resolve(false),
            crashLog: STORY_CRASH_LOG,
          }}
        />
      );
    case "settings-escape":
      return <SettingsUntilBack />;
    case "settings-find":
      return <SettingsToFind />;
    case "settings-vault-refused":
      return (
        <SettingsScreen
          app={APP}
          section="vault"
          actions={{
            setPreference: nothing,
            agentKeys: NO_AGENT_KEYS,
            forgetVault: nothing,
            setRetention: () => Promise.reject(new Error("the vault is read-only")),
            choose: nothing,
            back: nothing,
          }}
        />
      );
    default:
      return (
        <SettingsScreen
          app={APP}
          section={settingsSection(screen)}
          actions={{
            setPreference: nothing,
            agentKeys: NO_AGENT_KEYS,
            forgetVault: nothing,
            setRetention: idle,
            choose: nothing,
            back: nothing,
          }}
        />
      );
  }
}

/**
 * Settings on its Keyboard section until Back runs, then the vault's Home in its place, so the
 * story ends on a real screen.
 */
function SettingsUntilBack(): ReactNode {
  const [left, setLeft] = useState(false);
  if (left) return <VaultHome app={APP} actions={HOME_ACTIONS} />;
  return (
    <SettingsScreen
      app={APP}
      section="keyboard"
      actions={{
        setPreference: nothing,
        agentKeys: NO_AGENT_KEYS,
        forgetVault: nothing,
        setRetention: idle,
        choose: nothing,
        back: () => setLeft(true),
      }}
    />
  );
}

/**
 * A board a story adds to Home's list while the project is open, to see the list's motion.
 */
const FRESH_BOARD: TreeEntry = {
  id: "9@1",
  kind: "board",
  name: "Fresh board",
  parent: "1@1",
  index: 9,
  documentId: "01JB8Q00000000000000000NEW",
};

/**
 * A second project and its two boards, which a story brings in to switch projects.
 */
const WORK_PROJECT: readonly TreeEntry[] = [
  WORK,
  {
    ...FRESH_BOARD,
    id: "10@1",
    name: "Roadmap",
    parent: "4@1",
    documentId: "01JB8Q0000000000000000RDM",
  },
  {
    ...FRESH_BOARD,
    id: "11@1",
    name: "Retro",
    parent: "4@1",
    documentId: "01JB8Q0000000000000000RTR",
  },
];

/**
 * A third board of the second project, which arrives a moment after the first two.
 */
const WORK_LATE: TreeEntry = {
  ...FRESH_BOARD,
  id: "12@1",
  name: "Plan B",
  parent: "4@1",
  documentId: "01JB8Q000000000000000PLNB",
};

/**
 * Home with a project's boards that a story changes by an event: `{ add: true }` adds a fresh
 * board, `{ remove: id }` takes one away, `{ reverse: true }` turns the list round, `{ work: true }`
 * adds a second project with two boards of its own.
 */
function HomeChanging(): ReactNode {
  const [entries, setEntries] = useState<readonly TreeEntry[]>([PROJECT, BOARD, STARRED]);
  const [stamped, setStamped] = useState(false);
  useEffect(() => {
    const change = (event: Event) => {
      const detail: unknown = event instanceof CustomEvent ? event.detail : null;
      const asked = typeof detail === "object" && detail !== null ? detail : {};
      if (Reflect.get(asked, "stamp") === true) setStamped(true);
      setEntries((kept) => {
        if (Reflect.get(asked, "add") === true) return [...kept, FRESH_BOARD];
        if (Reflect.get(asked, "work") === true) return [...kept, ...WORK_PROJECT];
        if (Reflect.get(asked, "workMore") === true) return [...kept, WORK_LATE];
        const gone = Reflect.get(asked, "remove");
        if (typeof gone === "string") return kept.filter((entry) => entry.id !== gone);
        if (Reflect.get(asked, "reverse") === true) {
          return [kept[0], ...kept.slice(1).reverse()].flatMap((entry) =>
            entry === undefined ? [] : [entry]
          );
        }
        return kept;
      });
    };
    document.addEventListener("story-boards", change);
    return () => document.removeEventListener("story-boards", change);
  }, []);
  // Once stamped the first board was changed lately, so Last changed puts it before the others.
  const summaries = stamped
    ? { [BOARD_ID]: { blocks: 6, notes: 3, editedAt: "2026-11-20T10:00:00.000Z" } }
    : APP.summaries;
  return <VaultHome app={{ ...APP, entries: [...entries], summaries }} actions={HOME_ACTIONS} />;
}

/**
 * Settings that follows a choice of section, on General, so a search can jump to another one.
 */
function SettingsToFind(): ReactNode {
  const [section, setSection] = useState<SettingsSection>("general");
  return (
    <SettingsScreen
      app={APP}
      section={section}
      actions={{
        setPreference: nothing,
        agentKeys: NO_AGENT_KEYS,
        forgetVault: nothing,
        setRetention: idle,
        choose: setSection,
        back: nothing,
      }}
    />
  );
}

/**
 * Types `words` into the field that finds a setting, as a person does.
 */
async function typeIntoFindSetting(page: Document, words: string): Promise<HTMLInputElement> {
  const field = page.querySelector<HTMLInputElement>("input[aria-label='Find a setting']");
  expectTrue(field !== null, "the Find a setting field is there");
  if (field === null) throw new Error("no Find a setting field");
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, words);
  field.dispatchEvent(new Event("input", { bubbles: true }));
  await new Promise((resolve) => setTimeout(resolve, 50));
  return field;
}

/**
 * Presses Escape on `target`, as the keyboard does, and lets the page draw.
 */
async function pressEscape(target: Element): Promise<void> {
  target.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    }),
  );
  await new Promise((resolve) => setTimeout(resolve, 50));
}

/**
 * Draws a screen inside the app's root, as the page does.
 */
/**
 * Home with the packing list's picture arriving after the core paints it in the background.
 */
function BackgroundPreviewsHome(): ReactNode {
  const [pictures] = useState(backgroundPictures);
  return (
    <VaultHome
      app={{ ...APP, entries: [PROJECT, BOARD, STARRED] }}
      actions={{ ...HOME_ACTIONS, readPreview: pictures.read, paintPreview: pictures.paint }}
    />
  );
}

/**
 * The core cannot be reached (#1191): the crash screen (#1282), and the launch screen once Reload
 * asks the core again.
 */
function CoreFailureStory(): ReactNode {
  const [failed, setFailed] = useState(true);
  return failed
    ? <CoreFailure message="The core stopped answering." onRetry={() => setFailed(false)} />
    : <LaunchScreen vault="My vault" slowAfterMs={0} />;
}

/**
 * The approval dialog whose answers take a while to land, counting how many it sends (#1191).
 */
function ApprovalDoubleStory(): ReactNode {
  const [sent, setSent] = useState(0);
  return (
    <>
      <p className="m-6">Answers sent: {sent}</p>
      <AgentApproval
        request={{ id: "r1", name: "Research agent", status: "waiting" }}
        place={{ vault: "My vault", board: BOARD, project: PROJECT }}
        onAnswer={() => {
          setSent((count) => count + 1);
          return new Promise((resolve) => setTimeout(resolve, 2_000));
        }}
      />
    </>
  );
}

/**
 * Home with a refused row action's notice over it (#1191): the screen stays.
 */
function RefusalOnHomeStory(): ReactNode {
  useEffect(() => {
    sayRefusal(new Error("That board is not in this vault any more."));
    return () => useNavStore.getState().setNotice(null);
  }, []);
  return (
    <>
      <VaultHome app={APP} actions={HOME_ACTIONS} />
      <NavNotice />
    </>
  );
}

/**
 * The screens about a refusal or a core that cannot be reached, or undefined for any other.
 */
function refusalScreens(screen: Screen): ReactNode | undefined {
  switch (screen) {
    case "core-failure":
      return <CoreFailureStory />;
    case "approval-double":
      return <ApprovalDoubleStory />;
    case "refusal-on-home":
      return <RefusalOnHomeStory />;
    default:
      return undefined;
  }
}

function ScreenStory(props: ScreenArgs): ReactNode {
  useEffect(() => {
    if (props.moreContrast !== true) return;
    applyMoreContrast("on");
    return () => applyMoreContrast("off");
  }, [props.moreContrast]);
  return (
    <ExplorerContext.Provider value={nothing}>
      <div className="nui-app nui-root" style={{ height: "100vh" }}>
        {homeScreens(props.screen) ?? refusalScreens(props.screen) ?? otherScreens(props.screen)}
      </div>
    </ExplorerContext.Provider>
  );
}

/**
 * The stories' title and full-screen layout.
 */
const meta: StoryMeta<ScreenArgs> = {
  title: "App/Screens",
  render: (args) => <ScreenStory {...args} />,
  args: { screen: "welcome" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A story of `screen` whose play function checks the page shows every one of `texts`.
 */
function shows(
  screen: Screen,
  name: string,
  texts: readonly string[],
): Story<ScreenArgs> {
  return {
    name,
    args: { screen },
    play: (context: PlayContext<ScreenArgs>) => {
      // Dialogs draw in a layer outside the story's element, so the whole page is read.
      const page = context.canvasElement.ownerDocument.body.textContent ?? "";
      for (const text of texts) {
        expectTrue(page.includes(text), `${name} shows "${text}"`);
      }
      return Promise.resolve();
    },
  };
}

/**
 * Checks an open confirmation is an alert dialog whose `dangerous` action is drawn destructive
 * and that focus arrived on Cancel, so Enter on arrival is the safe answer (#1192). Focus moves
 * in an effect after the dialog draws, so this waits a moment first.
 */
async function expectFocusOnCancel(page: Document, dangerous: string): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 50));
  const dialog = page.querySelector("[role='alertdialog']");
  expectTrue(dialog !== null, "the confirmation is an alert dialog");
  expectTrue(dialog?.getAttribute("data-destructive") === "true", "marked destructive");
  const danger = dialog?.querySelector(`.nui-dialog__actions button[value="${dangerous}"]`);
  expectTrue(
    danger?.getAttribute("data-variant") === "destructive",
    `${dangerous} is drawn destructive`,
  );
  const focused = page.activeElement;
  expectTrue(
    focused instanceof HTMLButtonElement && focused.value === "Cancel",
    "focus arrives on Cancel",
  );
}

/**
 * The Sections of a settings page once `count` of them have drawn (the lazy ones load their
 * messages first), or what there is after a second.
 */
async function settingsSections(page: Document, count: number): Promise<HTMLElement[]> {
  const read = () => [...page.querySelectorAll<HTMLElement>("[data-settings-content] > *")];
  for (let tries = 0; tries < 20 && read().length < count; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return read();
}

/**
 * Where a box's content starts on `side`: its edge moved in by its padding.
 */
function inner(element: HTMLElement, side: "top" | "bottom" | "left"): number {
  const box = element.getBoundingClientRect();
  const style = getComputedStyle(element);
  if (side === "top") return box.top + parseFloat(style.paddingTop);
  if (side === "bottom") return box.bottom - parseFloat(style.paddingBottom);
  return box.left + parseFloat(style.paddingLeft);
}

/**
 * Checks a settings page's rhythm (#1178, #1188): every child of the column is a Section,
 * the first starts at the column's top, two Sections' contents are `section-padding` twice
 * (48) apart, and list rows, empty lines and buttons start on the column's edge.
 */
async function checkSettingsRhythm(page: Document, count: number): Promise<void> {
  const sections = await settingsSections(page, count);
  const column = page.querySelector<HTMLElement>("[data-settings-content]");
  expectTrue(column !== null && sections.length >= count, `${count} sections drawn`);
  expectNear(
    sections[0]?.getBoundingClientRect().top ?? NaN,
    column.getBoundingClientRect().top,
    0.5,
    "the first Section's top",
  );
  expectNear(
    inner(sections[0] ?? column, "top"),
    column.getBoundingClientRect().top,
    0.5,
    "the first Section's content at the column's top",
  );
  for (let index = 1; index < sections.length; index++) {
    const before = sections[index - 1];
    const after = sections[index];
    expectTrue(after?.classList.contains("nui-section") ?? false, "each child is a Section");
    if (before === undefined || after === undefined) continue;
    expectNear(
      inner(after, "top") - inner(before, "bottom"),
      48,
      0.5,
      `the space above Section ${index + 1}`,
    );
  }
  const edge = column.getBoundingClientRect().left;
  const starts = column.querySelectorAll<HTMLElement>(".nui-list-row, .nui-list__empty");
  for (const row of starts) expectNear(inner(row, "left"), edge, 0.5, "a row's start");
  const buttons = column.querySelectorAll<HTMLElement>(".nui-section__content > div > .nui-button");
  for (const button of buttons) {
    expectNear(button.getBoundingClientRect().left, edge, 0.5, "a button's edge");
  }
}

/**
 * A settings story that checks `texts` as `shows` does, and then the page's rhythm with at
 * least `count` Sections.
 */
function showsInRhythm(
  screen: Screen,
  name: string,
  texts: readonly string[],
  count: number,
): Story<ScreenArgs> {
  const story = shows(screen, name, texts);
  return {
    ...story,
    play: async (context: PlayContext<ScreenArgs>) => {
      await story.play?.(context);
      await checkSettingsRhythm(context.canvasElement.ownerDocument, count);
    },
  };
}

/**
 * A story of a dialog whose body runs past the window (#1187): it shows `texts`, and its body
 * says it has more below with a shadow at its foot, and more above once scrolled to the end.
 */
function showsScrolling(
  screen: Screen,
  name: string,
  texts: readonly string[],
): Story<ScreenArgs> {
  const story = shows(screen, name, texts);
  return {
    ...story,
    play: async (context: PlayContext<ScreenArgs>) => {
      await story.play?.(context);
      await dialogBodyShowsMore(name);
    },
  };
}

export const FirstRun = shows("welcome", "Welcome", [
  "Get started",
  "Open an existing vault",
]);
export const VaultLauncher = shows("launcher", "Vault launcher", [
  "Recent vaults",
  "Archive 2025",
]);
export const LauncherOpenElsewhere = shows(
  "launcher-windows",
  "Vault launcher, a vault open in another window",
  ["Recent vaults", "My vault", "Open in another window"],
);
export const LauncherOpenInNewWindow: Story<ScreenArgs> = {
  name: "Vault launcher, a row's menu offers Open in new window",
  args: { screen: "launcher-windows" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const more = page.querySelector<HTMLElement>("[aria-label='More actions for Client work']");
    expectTrue(more !== null, "the vault has its More button");
    more?.click();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const menu = page.body.textContent ?? "";
    expectTrue(menu.includes("Open in new window"), "the menu offers Open in new window");
  },
};
export const ProjectAgentWorking = shows(
  "project-working",
  "Project home, an agent working",
  [
    "Trip budget",
    "An agent is working on this board",
  ],
);
export const HomeNoProjects = shows("home-empty", "Home, no projects", [
  "Start your first project",
  "Try the sample project",
]);
export const ProjectNoBoards = shows("project-empty", "Project, no boards", [
  "No boards yet",
  "Or start from",
]);
export const ProjectHome = shows("project", "Project home", [
  "Japan trip 2027",
  "Trip budget",
]);
/**
 * Checks the board cards of the project home read whole (#1190): every name fits its title
 * with no ellipsis beside the star and the More button, and every card has its meta line, so
 * the cards of a row match.
 */
function expectCardsWhole(page: Document): void {
  const cards = [...page.querySelectorAll("[aria-label='Boards'] .nui-board-card")];
  expectTrue(cards.length > 0, "the grid has cards");
  for (const card of cards) {
    const title = card.querySelector(".nui-board-card__title");
    const name = title?.textContent ?? "";
    expectTrue(
      title !== null && title.scrollWidth <= title.clientWidth,
      `"${name}" shows whole (${title?.scrollWidth} of ${title?.clientWidth} px)`,
    );
    const meta = card.querySelector(".nui-board-card__meta")?.textContent ?? "";
    expectTrue(meta !== "", `"${name}" has a meta line`);
  }
}

/**
 * How many parts a card's preview box draws besides its picture and the skeleton that holds the
 * picture's place until it has decoded: the kit's made-up miniature, which must be none (#1226).
 */
function madeUpParts(box: Element | null): number {
  return [...(box?.children ?? [])].filter((part) => !part.hasAttribute("data-card-preview"))
    .length;
}

export const ProjectPreviews: Story<ScreenArgs> = {
  name: "Project home, cached pictures on the cards",
  args: { screen: "project-previews" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const grid = () => page.querySelector("[aria-label='Boards']");
    const pictures = () => [...(grid()?.querySelectorAll("[data-card-preview='picture']") ?? [])];
    // The picture is read once the card is near the screen, and shown when the core answers.
    for (let attempt = 0; attempt < 100 && pictures().length === 0; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const shown = pictures();
    expectTrue(
      shown.length === 1,
      `one board shows its picture (${shown.length}; grids ${
        page.querySelectorAll("[aria-label='Boards']").length
      }, previews ${
        [...page.querySelectorAll("[data-card-preview]")].map((each) =>
          each.getAttribute("data-card-preview")
        ).join(",")
      }, cards ${page.querySelectorAll(".nui-board-card").length}, wrapped ${
        page.querySelectorAll("[data-card-has-picture]").length
      }, with picture ${
        page.querySelectorAll("[data-card-has-picture=yes]").length
      }, window ${innerWidth} by ${innerHeight}, first card top ${
        page.querySelector(".nui-board-card")?.getBoundingClientRect().top
      })`,
    );
    const image = shown[0];
    expectTrue(image instanceof HTMLImageElement, "the picture is an image");
    if (!(image instanceof HTMLImageElement)) return;
    await image.decode();
    expectTrue(image.naturalWidth === 640, "the picture decoded at its size");
    expectTrue(image.getAttribute("aria-hidden") === "true", "hidden from assistive technology");
    expectTrue(getComputedStyle(image).pointerEvents === "none", "it takes no pointer");
    // It sits in the preview box of the trip budget's card, in place of the miniature: the box
    // holds the picture alone, so no made-up tiles show round it (#1226).
    const card = image.closest(".nui-board-card");
    expectTrue(card?.querySelector("h3")?.textContent === "Trip budget", "on the trip budget");
    expectTrue(
      image.parentElement?.classList.contains("nui-board-card__preview") === true,
      "inside the card's preview box",
    );
    expectTrue(madeUpParts(image.parentElement) === 0, "no miniature under the picture");
    // The boards with no picture, and the one that could not be read, hold their picture's place (the skeleton, or the dotted canvas alone once the core answered none).
    const cards = [...(grid()?.querySelectorAll(".nui-board-card") ?? [])];
    expectTrue(cards.length === 3, `three cards (${cards.length})`);
    for (const other of cards.filter((each) => each !== card)) {
      expectTrue(other.querySelector("[data-card-preview=picture]") === null, "no picture on it");
      const box = other.querySelector(".nui-board-card__preview");
      expectTrue(box !== null && madeUpParts(box) === 0, "no made-up miniature in its place");
    }
    expectCardsWhole(page);
  },
};
/**
 * Every card draws the skeleton (while loading) or the dotted canvas alone (once answered none) in its
 * preview box and never a made-up miniature, with nothing moved.
 */
async function expectPlaces(context: PlayContext<ScreenArgs>, settled: boolean): Promise<void> {
  const page = context.canvasElement.ownerDocument;
  await new Promise((resolve) => setTimeout(resolve, settled ? 300 : 150));
  const cards = [...page.querySelectorAll("[aria-label='Boards'] .nui-board-card")];
  expectTrue(cards.length === 2, `two cards (${cards.length})`);
  for (const card of cards) {
    const box = card.querySelector(".nui-board-card__preview");
    // Loading holds the picture's place with the skeleton; once the core has answered none the
    // box is the dotted canvas alone (nothing is being read, ADR-0567). Never a made-up miniature.
    expectTrue(
      (box?.querySelector("[data-card-preview=skeleton]") !== null) === !settled,
      settled ? "no skeleton once the core answered" : "the place is held",
    );
    expectTrue(box?.querySelector("[data-card-preview=picture]") === null, "no picture");
    expectTrue(box?.childElementCount === (settled ? 0 : 1), "nothing else is drawn in the box");
    expectTrue(box?.getBoundingClientRect().height !== 0, "the box keeps its size");
  }
  expectCardsWhole(page);
}
export const ProjectPreviewsLoading: Story<ScreenArgs> = {
  name: "Project home, the cards' pictures loading",
  args: { screen: "project-previews-loading" },
  play: (context: PlayContext<ScreenArgs>) => expectPlaces(context, false),
};
export const ProjectPreviewsFailed: Story<ScreenArgs> = {
  name: "Project home, the cards' pictures could not be read",
  args: { screen: "project-previews-failed" },
  play: (context: PlayContext<ScreenArgs>) => expectPlaces(context, true),
};
export const ProjectPreviewsBackground: Story<ScreenArgs> = {
  name: "Project home, a picture painted in the background arrives",
  args: { screen: "project-previews-background" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const pictures = () => [...page.querySelectorAll("[data-card-preview='picture']")];
    // The trip budget has its picture at once; the packing list has the miniature until the
    // core says it painted one, and then its card shows the picture too.
    for (let attempt = 0; attempt < 100 && pictures().length < 1; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expectTrue(pictures().length === 1, `one picture at first (${pictures().length})`);
    for (let attempt = 0; attempt < 100 && pictures().length < 2; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expectTrue(
      pictures().length === 2,
      `the painted board's picture arrived (${pictures().length})`,
    );
    // Each picture replaced its card's miniature, the one that arrived late too (#1226).
    for (const picture of pictures()) {
      expectTrue(madeUpParts(picture.parentElement) === 0, "no miniature under it");
    }
  },
};
export const ProjectHomeRightClick: Story<ScreenArgs> = {
  name: "Project home, right-click menus",
  args: { screen: "project" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const rows = () =>
      [...page.querySelectorAll("[role='menuitem']")].map((row) => row.textContent ?? "");
    const rightClick = async (element: Element | null | undefined) => {
      element?.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: 200,
          clientY: 200,
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 50));
    };
    // A board card's right-click opens the card's own menu.
    await rightClick(page.querySelector(".nui-board-card [class*='title']"));
    expectTrue(
      rows().some((row) => row.startsWith("Rename board")),
      "the board card's menu opens",
    );
    page.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    page.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    // A project row's menu belongs to the navigation panel's rows (its stories), since Home
    // draws no project list of its own (ADR-0565).
  },
};
export const BoardCardMenu: Story<ScreenArgs> = {
  name: "Project home, a starred board and its menu",
  args: { screen: "project-starred" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    // The starred board comes first, ahead of the board made before it.
    const titles = [...page.querySelectorAll("[aria-label='Boards'] h3")].map((
      title,
    ) => title.textContent);
    expectTrue(
      titles[0] === "Packing list",
      `the starred board is first: ${titles.join(", ")}`,
    );
    const more = page.querySelector<HTMLElement>(
      "[aria-label='More actions for Packing list']",
    );
    expectTrue(more !== null, "the starred board has its More button");
    // Both starred names, the longer of 16 letters, read whole, as every card's meta line does.
    expectCardsWhole(page);
    more?.click();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const menu = page.body.textContent ?? "";
    for (
      const row of ["Move to project", "Unstar", "Export board", "Delete board"]
    ) {
      expectTrue(menu.includes(row), `the board's menu offers ${row}`);
    }
  },
};
export const NewProjectNameInUse = shows(
  "new-project",
  "New project, name in use",
  [
    "Another project is called this",
  ],
);
export const OnboardingVault = shows(
  "onboarding-vault",
  "Onboarding, the vault",
  [
    "Create your vault",
  ],
);
export const OnboardingAgents: Story<ScreenArgs> = {
  name: "Onboarding, agents, a provider first and then an agent",
  args: { screen: "onboarding-agents" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const text = context.canvasElement.ownerDocument.body.textContent ?? "";
    expectTrue(text.includes("Add a model provider"), "the step offers the provider");
    expectTrue(text.includes("Create an agent"), "and the agent");
    expectTrue(text.includes("Set up in Settings"), "and offers the way to do both");
    expectTrue(!text.includes("Nothing is needed"), "never that nothing is needed");
    // The step moves focus to its primary once it has mounted.
    const page = context.canvasElement.ownerDocument;
    for (let tries = 0; tries < 20; tries++) {
      if (page.activeElement?.textContent?.includes("Set up in Settings") === true) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expectTrue(
      page.activeElement?.textContent?.includes("Set up in Settings") === true,
      "and focus starts on Set up in Settings",
    );
    expectTrue(!text.includes("127.0.0.1"), "and gives no bare address");
  },
};
export const OnboardingAgentsMoved: Story<ScreenArgs> = {
  name: "Onboarding, agents, the address is on another port",
  args: { screen: "onboarding-agents-moved" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const text = context.canvasElement.ownerDocument.body.textContent ?? "";
    // The step shows the address really in use, and says an agent set up earlier needs it.
    expectTrue(text.includes("http://127.0.0.1:47330/mcp"), "the step shows the address in use");
    expectTrue(text.includes("Another program is using the usual port"), "and why it moved");
    expectTrue(text.includes("needs this new address"), "and who needs it");
    expectTrue(!text.includes("connect right now"), "it is not a warning");
    expectTrue(!text.includes("47321"), "and the usual address is never shown");
    // The address's Copy is not where Enter on arrival lands: focus starts on Set up in Settings.
    const page = context.canvasElement.ownerDocument;
    for (let tries = 0; tries < 20; tries++) {
      if (page.activeElement?.textContent?.includes("Set up in Settings") === true) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expectTrue(
      page.activeElement?.textContent?.includes("Set up in Settings") === true,
      "focus starts on Set up in Settings, not on the address",
    );
  },
};
export const OnboardingAgentsUnavailable: Story<ScreenArgs> = {
  name: "Onboarding, agents, the address could not open",
  args: { screen: "onboarding-agents-unavailable" },
  play: (context: PlayContext<ScreenArgs>) => {
    const text = context.canvasElement.ownerDocument.body.textContent ?? "";
    // The core sends no address only when it could not open one, so the step warns as Settings
    // does and says where the address shows once Notorious restarts (#1214).
    expectTrue(text.includes("Agents can't connect right now"), "the step says agents can't");
    expectTrue(text.includes("another app is using its port"), "and why");
    expectTrue(text.includes("shows in Settings, under Agents"), "and where it shows then");
    expectTrue(!text.includes("once the app is running"), "never that the app is not running");
    return Promise.resolve();
  },
};
export const OnboardingNameRefused: Story<ScreenArgs> = {
  name: "Onboarding, the vault, a refused name",
  args: { screen: "onboarding-vault" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const name = page.querySelector<HTMLInputElement>("#onboard-vault-name");
    expectTrue(name !== null, "the name field is there");
    if (name === null) return;
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    setter?.call(name, "Plans?");
    name.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    const create = [...page.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent?.trim() === "Create vault",
    );
    create?.click();
    await new Promise((resolve) => setTimeout(resolve, 50));
    // The refusal is under Name (its field holds the name input), not under Location (#465).
    const nameField = name.closest(".nui-field");
    const location = page.querySelector("#onboard-vault-location")?.closest(
      ".nui-field",
    );
    expectTrue(
      nameField?.textContent?.includes("Names can't contain") ?? false,
      "under Name",
    );
    expectTrue(
      !(location?.textContent?.includes("Names can't") ?? true),
      "not under Location",
    );
  },
};
export const Launch = shows("launch", "Launch, slow", ["Opening My vault"]);
export const EmptyBoardPrompt = shows("prompt", "Empty board's prompt box", [
  "What are you working on?",
]);
export const EmptyBoardPromptSetup: Story<ScreenArgs> = {
  name: "Empty board's prompt box, the setup line opens Settings, Agents",
  args: { screen: "prompt" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const link = page.querySelector<HTMLButtonElement>(".nui-prompt-box__setup-link");
    expectTrue(link !== null, "the box has its setup line");
    if (link === null) return;
    useAppStore.getState().openSettings(null);
    link.click();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const opened = useAppStore.getState().settings;
    // Settings, Agents holds the address and the models, so no dialog repeats a part of it.
    useAppStore.getState().openSettings(null);
    expectTrue(opened === "agents", `the setup line opened Settings on ${String(opened)}`);
    expectTrue(page.querySelector("[role='dialog']") === null, "and no dialog");
  },
};
export const EmptyBoardPromptWheel: Story<ScreenArgs> = {
  name: "Empty board's prompt box, the wheel goes to the board",
  args: { screen: "prompt-wheel" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    BOARD_WHEELS.length = 0;
    const note = page.querySelector(
      "[data-prompt-box] button[aria-label='Note']",
    );
    const field = page.querySelector<HTMLTextAreaElement>(
      "[data-prompt-box] textarea",
    );
    expectTrue(
      note !== null && field !== null,
      "the box has its Note button and its field",
    );
    if (note === null || field === null) return;
    // The quick-add hints teach the board's own keys: D picks the Note tool.
    expectTrue(
      note.getAttribute("aria-keyshortcuts") === "D",
      "Note's key is D",
    );
    // Ctrl+wheel and a plain wheel over the buttons and over short text reach the board.
    await turnWheel(note, true);
    await turnWheel(note, false);
    await turnWheel(field, true);
    await turnWheel(field, false);
    expectTrue(
      BOARD_WHEELS.join(",") === "zoom,scroll,zoom,scroll",
      `the board heard every wheel: ${BOARD_WHEELS.join(",")}`,
    );
    // Text taller than the field keeps a plain wheel to scroll itself; Ctrl+wheel still zooms.
    const setter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )?.set;
    setter?.call(
      field,
      Array.from({ length: 40 }, (_, line) => `line ${line}`).join("\n"),
    );
    field.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expectTrue(
      field.scrollHeight > field.clientHeight,
      "forty lines scroll in the field",
    );
    BOARD_WHEELS.length = 0;
    await turnWheel(field, false);
    await turnWheel(field, true);
    expectTrue(
      BOARD_WHEELS.join(",") === "zoom",
      `the text kept its scroll: ${BOARD_WHEELS}`,
    );
  },
};
export const FolderFieldWithBrowse = shows(
  "folder-field",
  "Folder field with Browse",
  ["Browse"],
);
export const MainMenu = shows("main-menu", "Main menu, on a board", [
  "File",
  "Edit",
  "View",
  "Agents",
  "Window",
  "Help",
]);
/**
 * The words of the main menu row that has the keyboard, its key caps left out.
 */
function focusedMenuRow(): string {
  const row = document.activeElement?.closest("[role^='menuitem']");
  return (row?.querySelector(".nui-menu__text")?.textContent ?? "").trim();
}

/**
 * The words of the File submenu's row named `label`, with its key caps.
 */
function fileRowText(label: string): string {
  const rows = [...(menuPanels()[1]?.querySelectorAll("[role^='menuitem']") ?? [])];
  const row = rows.find((item) =>
    (item.querySelector(".nui-menu__text")?.textContent ?? "").trim() === label
  );
  return (row?.textContent ?? "").replace(/\s+/g, " ").trim();
}

export const MainMenuFile: Story<ScreenArgs> = {
  name: "Main menu, File's New board and New project",
  args: { screen: "main-menu" },
  play: async () => {
    NAVIGATED.length = 0;
    // The keyboard starts on File; Right opens it on New board, whose caps read Ctrl + T.
    await waitUntil(() => focusedMenuRow() === "File", "the keyboard on File");
    await pressInMenu("ArrowRight");
    await waitUntil(() => focusedMenuRow() === "New board", "the keyboard on New board");
    expectTrue(
      /Ctrl[\s+]*T$/.test(fileRowText("New board")),
      `New board shows Ctrl T: ${fileRowText("New board")}`,
    );
    expectTrue(
      /Ctrl[\s+]*Shift[\s+]*P$/.test(fileRowText("New project")),
      `New project shows Ctrl Shift P: ${fileRowText("New project")}`,
    );
    // Down to New project, and Enter runs its registered command.
    await pressInMenu("ArrowDown");
    expectEqual(focusedMenuRow(), "New project", "one row down is New project");
    await pressInMenu("Enter");
    await waitUntil(() => NAVIGATED.length > 0, "the row ran its command");
    expectEqual(NAVIGATED.join(","), "app.nav.new_project", "New project runs app.nav.new_project");
  },
};
export const SwitcherRowMenu = shows(
  "switcher-menu",
  "Board switcher, a row's menu",
  [
    "Trip budget",
    "Move to project",
    "Star",
    "Delete board",
  ],
);
export const ExportBoard = shows("export", "Export a board", [
  "Export Trip budget",
  "JSON Canvas",
  "File",
  "Browse",
]);
export const ExportPdf = shows("export-pdf", "Export a PDF of the selected frames", [
  "Export Trip budget",
  "PDF",
  "Area",
  "Selection",
  "Scale",
  "4x",
  "As on screen",
  "Transparent",
]);
export const ExportPicture = shows("export-picture", "Export a picture of the selection", [
  "Export Trip budget",
  "Picture",
  "PNG",
  "JPG",
  "SVG",
  "Whole board",
  "Selection",
  "Scale",
  "Width",
  "About 2,208 by 1,128 pixels",
  "Include comments",
]);
export const ExportPictureShortWindow = showsScrolling(
  "export-picture-short",
  "Export a picture in a window 600 high",
  ["Export Trip budget", "Format", "Scale", "Export", "Cancel"],
);
export const ExportJpg = shows("export-jpg", "Export a JPG, which has no transparency", [
  "JPG",
  "A JPG keeps no transparency. Choose PNG or SVG to leave the background out.",
  "Transparent",
]);
export const ExportSvg = shows("export-svg", "Export the board as an SVG picture", [
  "SVG",
  "A vector picture, 1,104 by 564 pixels at 100%",
  "Background",
]);
export const ExportEveryPart = shows(
  "export-frame",
  "Export a picture of a frame, an area or the selection",
  [
    "Whole board",
    "Selection",
    "A frame",
    "Draw an area",
  ],
);
export const ExportProgress: Story<ScreenArgs> = {
  name: "Export under way",
  args: { screen: "export-progress" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const submit = page.querySelector<HTMLButtonElement>(
      "button[type='submit']",
    );
    expectTrue(submit !== null, "the dialog has its Export button");
    submit?.click();
    // Progress is shown in place once an export has run for 100 ms.
    await new Promise((resolve) => setTimeout(resolve, 250));
    const text = page.body.textContent ?? "";
    expectTrue(
      text.includes("Exporting Japan trip 2027"),
      "the bar names the export",
    );
    expectEqual(
      text.split("Exporting Japan trip 2027").length - 1,
      1,
      "the export is named once, not by the bar and the status line both",
    );
    expectTrue(
      text.includes("40 of 120 files"),
      "the bar says how far it has got",
    );
  },
};
/**
 * An export that never ends by itself: the person's Cancel ends it, as the core ends a real one,
 * with the cancel error (#1735).
 */
function CancelableExport(): ReactNode {
  const [stop, setStop] = useState<(() => void) | null>(null);
  return (
    <SaveChooserContext.Provider value={() => Promise.resolve(null)}>
      <ExportDialog
        name="Trip budget"
        folder={DOCUMENTS}
        oneFile
        picture={{ selected: 0, bounds: () => ({ x: 0, y: 0, w: 1_104, h: 564 }) }}
        initialFormat="png"
        onExport={() =>
          new Promise((_resolve, reject) => {
            // The core's cancel reaches the page as a refusal with the `canceled` problem.
            setStop(() => () =>
              reject(new BridgeError("The export was canceled", EXPORT_PROBLEMS.canceled))
            );
          })}
        onCancel={() => {
          stop?.();
          return Promise.resolve(true);
        }}
        onDone={nothing}
        onClose={nothing}
      />
    </SaveChooserContext.Provider>
  );
}

/**
 * The refusal the core gives an export its drive will not hold (#1381).
 */
const NO_SPACE_REFUSAL =
  "The export needs 240 MB; the drive has 120 MB free. Free some space or choose another drive";

/**
 * The sizes that refusal carries as facts (#2991): 4.41 GB needed and 1.99 GB free, which the dialog
 * says as 4.5 GB (rounded up) and 1.9 GB (rounded down).
 */
const NO_SPACE_FACTS = { needed: 4.41 * 1024 ** 3, free: 1.99 * 1024 ** 3 };

export const ExportNoSpace: Story<ScreenArgs> = {
  name: "Export refused, not enough space",
  args: { screen: "export-no-space" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const submit = await buttonNamed(page, "Export");
    expectTrue(submit !== undefined, "the dialog has its Export button");
    submit?.click();
    await waitUntil(
      () => (page.body.textContent ?? "").includes("The export needs 4.5 GB"),
      "the refusal shows, in the catalog's words, with both sizes",
    );
    const text = page.body.textContent ?? "";
    expectTrue(text.includes("the drive has 1.9 GB free"), "the free space is rounded down");
    expectTrue(text.includes("Your work is safe."), "the work is said to be safe first");
    expectTrue(!text.includes("240 MB"), "the core's English message is for the log, not the page");
    expectTrue(text.includes("Export My vault"), "the dialog stays open");
    // A refusal that is not about the path is a danger alert, and does not mark the folder field.
    const alert = page.querySelector("[role='alert']");
    expectTrue(
      (alert?.textContent ?? "").includes("The export needs 4.5 GB"),
      "an alert says it",
    );
    expectTrue(alert?.closest("[data-export-failure]") !== null, "in the failure notice");
    const field = page.querySelector<HTMLInputElement>("#export-folder");
    expectEqual(field?.getAttribute("aria-invalid"), null, "the folder field is not marked");
  },
};
export const ExportCancel: Story<ScreenArgs> = {
  name: "Export canceled while it paints",
  args: { screen: "export-cancel" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const submit = await buttonNamed(page, "Export");
    expectTrue(submit !== undefined, "the dialog has its Export button");
    submit?.click();
    await waitUntil(
      () => (page.body.textContent ?? "").includes("Painting the picture"),
      "progress shows in place once the export runs long",
    );
    expectTrue(
      (page.body.textContent ?? "").includes("Exporting Trip budget"),
      "the bar names the export",
    );
    const cancel = await buttonNamed(page, "Cancel");
    expectTrue(cancel !== undefined, "Cancel stays beside Export while it paints");
    cancel?.click();
    await waitUntil(
      () => (page.body.textContent ?? "").includes("Export canceled. Nothing was written."),
      "the dialog says nothing was written",
    );
    expectTrue(
      (page.body.textContent ?? "").includes("Export Trip budget"),
      "the dialog stays open, ready to try again",
    );
    // A cancel is a neutral line in the polite region, never an error on the file.
    const status = page.querySelector("[role='status'][data-export-estimate]");
    expectTrue(
      (status?.textContent ?? "").includes("Export canceled."),
      "the polite region says it",
    );
    expectEqual(
      page.querySelector("#export-file")?.getAttribute("aria-invalid"),
      null,
      "the file field is not marked invalid by a cancel",
    );
    expectTrue(page.querySelector("[role='alert']") === null, "a cancel is no alert");
  },
};
export const ExportProject = shows("export-project", "Export a project", [
  "Export Japan trip 2027",
  "Folder",
  "Browse",
]);
export const ExportMarkdown = shows("export-markdown", "Export a board as Markdown", [
  "Export Japan trip 2027",
  "Keep text and highlight colors",
]);
export const ExportMarkdownSelection = shows(
  "export-markdown-selection",
  "Export the selection as Markdown",
  ["Export Japan trip 2027", "Keep text and highlight colors", "Whole board", "Selection"],
);
export const AgentAsks = shows("approval", "An agent asks to connect", [
  "Research agent wants to work in My vault",
  "This project",
]);
export const AgentAsksForMore = shows(
  "approval-wider",
  "An agent asks for more",
  [
    "Research agent wants to reach more of My vault",
    "It can change one board.",
    "To file the packing list in Japan.",
  ],
);
export const AgentAskExpired = shows(
  "approval-expired",
  "An agent's request expired",
  [
    "This request expired",
  ],
);
/**
 * The button on the page whose text is `label`, waiting up to two seconds for its words to load.
 */
async function buttonNamed(page: Document, label: string): Promise<HTMLButtonElement | undefined> {
  for (let tries = 0; tries < 40; tries += 1) {
    const found = [...page.querySelectorAll<HTMLButtonElement>("button")].find((button) =>
      button.textContent?.trim() === label
    );
    if (found !== undefined) return found;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return undefined;
}

export const CoreUnreachable: Story<ScreenArgs> = {
  name: "The core can't be reached, with Reload",
  args: { screen: "core-failure" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const text = page.body.textContent ?? "";
    expectTrue(text.includes("Notorious crashed"), "the crash screen says so");
    expectTrue(text.includes("Your work is saved"), "and that the work is saved");
    const retry = await buttonNamed(page, "Reload");
    expectTrue(retry !== undefined, "the crash screen offers Reload");
    retry?.click();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const after = page.body.textContent ?? "";
    expectTrue(!after.includes("Notorious crashed"), "Reload clears the failure");
    expectTrue(after.includes("Opening My vault"), "and asks the core again");
  },
};
export const AgentAsksDoubleAllow: Story<ScreenArgs> = {
  name: "An agent asks, Allow pressed twice sends one answer",
  args: { screen: "approval-double" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const allow = await buttonNamed(page, "Allow");
    expectTrue(allow !== undefined, "the dialog offers Allow");
    allow?.click();
    allow?.click();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const text = page.body.textContent ?? "";
    expectTrue(text.includes("Answers sent: 1"), "the second press sends nothing");
  },
};
export const RefusalOnHome = shows("refusal-on-home", "A refused row action, Home stays", [
  "That board is not in this vault any more.",
  "Japan trip 2027",
]);
export const DiskFull = shows("disk-full", "Can't save, the drive is full", [
  "Notorious can't save: the drive with My vault is full",
  "Try again",
]);
export const EditsWaiting = shows("edits-waiting", "Last edits wait for their file", [
  "Your work is safe, but some of your last edits may not be showing yet",
  "everything you do now is saved",
]);
export const RecoveredFiles = shows("recovered", "Files skipped as damaged", [
  "Some changes couldn't be read and were skipped",
  "Cut short before its last change",
]);
export const VaultUnreachable = shows("unreachable", "Can't reach the vault", [
  "Can't reach My vault",
  "Locate",
  "Close vault",
]);
export const VaultDenied = shows("denied", "Windows refuses the vault", [
  "Windows isn't letting Notorious write to My vault",
  "Try again",
]);
export const AppDataLost = shows("app-data-lost", "Welcome, app data lost", [
  "Notorious forgot where your vaults are",
  "Open My vault",
]);
/**
 * Waits for `words` to leave the page: a toast leaves over one motion beat after its action.
 */
async function leaves(page: Document, words: string): Promise<boolean> {
  for (let tries = 0; tries < 40 && page.body.innerText.includes(words); tries++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return !page.body.innerText.includes(words);
}

/**
 * The one button named `label` once the toast of the story before has finished leaving: a toast
 * leaves over one motion beat, and the next story starts inside it, so the first button found
 * may be the old toast's.
 */
async function soleButton(page: Document, label: string): Promise<HTMLButtonElement | undefined> {
  const named = () =>
    [...page.querySelectorAll<HTMLButtonElement>("button")]
      .filter((candidate) => candidate.textContent?.trim() === label);
  for (let tries = 0; tries < 40 && named().length > 1; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return named()[0];
}

export const AfterACrash = shows("crash", "After a crash", [
  "Notorious closed unexpectedly. Your work was saved.",
  "Details",
]);
export const AfterACrashDetails: Story<ScreenArgs> = {
  name: "After a crash, Details",
  args: { screen: "crash" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const details = await soleButton(page, "Details");
    expectTrue(details !== undefined, "the toast offers Details");
    details?.click();
    for (
      let tries = 0;
      tries < 40 && !page.body.innerText.includes("What happened");
      tries++
    ) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const text = page.body.innerText;
    expectTrue(
      text.includes("What happened"),
      `Details opens the crash Details (${text.slice(0, 200)})`,
    );
    expectTrue(text.includes("Notorious 0.3.0"), "with the version the marker knows");
    expectTrue(!text.includes("This keeps happening"), "no repeat card without the crash log");
    expectTrue(await leaves(page, "Your work was saved."), "the toast has gone");
  },
};
export const AfterACrashFromTheLog: Story<ScreenArgs> = {
  name: "After a crash, Details from the crash log",
  args: { screen: "crash-logged" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const button = (label: string) =>
      [...page.querySelectorAll<HTMLButtonElement>("button")]
        .find((candidate) => candidate.textContent?.trim() === label);
    STORY_SEEN.splice(0);
    (await soleButton(page, "Details"))?.click();
    // Details reads the log once it is open.
    for (let tries = 0; tries < 40 && !page.body.innerText.includes("2nd"); tries++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const text = page.body.innerText;
    expectTrue(
      text.includes("Notorious itself"),
      `what stopped, from the log (${text.slice(0, 300)})`,
    );
    expectTrue(text.includes("2nd time today"), "how often, from the log");
    expectTrue(text.includes("This keeps happening"), "and the repeat card");
    expectTrue(seenCount() === 0, "not seen while Details shows it");
    button("Close")?.click();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expectTrue(seenCount() === 1, "seen once Details closes");
  },
};
export const AfterWindowsRestarted = shows("crash-restarted", "After Windows restarted it", [
  "Notorious closed unexpectedly and restarted. Your work was saved.",
  "Details",
]);
export const AfterWindowsRestartedDetails: Story<ScreenArgs> = {
  name: "After Windows restarted it, Details from the crash log",
  args: { screen: "crash-restarted" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const button = (label: string) =>
      [...page.querySelectorAll<HTMLButtonElement>("button")]
        .find((candidate) => candidate.textContent?.trim() === label);
    const before = page.body.innerText;
    expectTrue(!before.includes("NotoriousError"), "no stack on screen, only the calm words");
    STORY_SEEN.splice(0);
    (await soleButton(page, "Details"))?.click();
    // Details reads the log once it is open.
    for (let tries = 0; tries < 40 && !page.body.innerText.includes("First"); tries++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const text = page.body.innerText;
    expectTrue(
      text.includes("What happened"),
      `Details opens the crash Details (${text.slice(0, 300)})`,
    );
    expectTrue(
      text.includes("Notorious itself"),
      `what stopped, from the log (${text.slice(0, 300)})`,
    );
    expectTrue(text.includes("Notorious 0.8.0"), "the version, from the log");
    expectTrue(!text.includes("This keeps happening"), "one restart is no repeat");
    expectTrue(await leaves(page, "and restarted."), "the toast has gone");
    expectTrue(seenCount() === 0, "not seen while Details shows it");
    button("Close")?.click();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expectTrue(seenCount() === 1, "seen once Details closes");
  },
};
export const WhatsNew = shows("whats-new", "What's new", [
  "What's new in 0.12.0",
  "Got it",
]);
export const HomeExportedThenDeleted = shows(
  "home-toasts",
  "Home, exported then deleted",
  [
    "Exported Trip budget",
    "Deleted Packing list",
    "Undo",
  ],
);
export const ToastUnderDialog: Story<ScreenArgs> = {
  name: "A toast waits while a dialog is open",
  args: { screen: "toast-under-dialog" },
  play: async (context: PlayContext<ScreenArgs>) => {
    await new Promise((resolve) => setTimeout(resolve, 50));
    const text = context.canvasElement.ownerDocument.body.textContent ?? "";
    expectTrue(text.includes("Got it"), "the sheet is open");
    expectTrue(
      !text.includes("is ready"),
      "the toast is shelved, not over the sheet's buttons",
    );
  },
};
export const UpdateReady = shows("update-ready", "An update is ready", [
  "Notorious 0.12.0 is ready",
  "Restart now",
]);
export const UpdateToDownload: Story<ScreenArgs> = {
  name: "An update to download from its release page",
  args: { screen: "update-download" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    // The ready toast of the story before leaves over one motion beat; wait it out.
    for (let tries = 0; tries < 40 && page.body.innerText.includes("Restart now"); tries++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const text = page.body.innerText;
    expectTrue(text.includes("Notorious 0.12.0 is ready"), "the toast names the version");
    expectTrue(text.includes("release page opens in your browser"), "and says where it goes");
    expectTrue(
      !text.includes("Restart now"),
      `nothing restarts (${
        text.slice(Math.max(0, text.indexOf("Restart now") - 120), text.indexOf("Restart now") + 40)
      })`,
    );
    const download = [...page.querySelectorAll<HTMLButtonElement>("button")]
      .find((button) => button.textContent?.trim() === "Download");
    expectTrue(download !== undefined, "the toast offers Download");
    download?.click();
    expectTrue(
      await leaves(page, "Notorious 0.12.0 is ready"),
      "Download sends the person on and the toast goes",
    );
  },
};
export const MainMenuWithUpdate = shows(
  "main-menu-update",
  "Main menu, a newer release to download",
  ["Download Notorious 0.12.0", "What's new", "File"],
);
export const PageReload = shows(
  "page-reload",
  "The window reloads onto a newer page",
  [
    "Notorious was updated",
    "Reloading the window to pick it up.",
  ],
);
export const UpdateFailedInAbout = shows(
  "update-failed",
  "Settings, About, update failed",
  [
    "Couldn't install 0.12.0",
    "Try again",
  ],
);
export const CloseConfirmation: Story<ScreenArgs> = {
  name: "Closing would lose changes",
  args: { screen: "close-confirm" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const text = page.body.textContent ?? "";
    expectTrue(text.includes("Close Notorious?"), "the confirmation asks");
    expectTrue(text.includes("Close anyway"), "and offers Close anyway");
    await expectFocusOnCancel(page, "Close anyway");
  },
};
export const SettingsGeneral = showsInRhythm("settings-general", "Settings, General", [
  "On launch",
], 1);
export const SettingsAppearance = shows(
  "settings-appearance",
  "Settings, Appearance",
  [
    "Match system",
    "Reduce motion",
  ],
);
/**
 * Settings, Appearance and Home with the More contrast setting on (#2964, both themes): the cards'
 * edges, the fields' borders and the secondary text step up to their tokens, and every pair of
 * them holds its ratio (the page's computed colors are read, not the tokens).
 */
export const SettingsAppearanceMoreContrast: Story<ScreenArgs> = {
  name: "Settings, Appearance, More contrast on",
  args: { screen: "settings-appearance-contrast-on", moreContrast: true },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await holdsMoreContrast(page, "More contrast");
    // The kept setting is on, so the row, its words, its switch and the page's mark agree.
    const row = page.querySelector("[data-setting='contrast']");
    expectTrue(row !== null, "the More contrast row is drawn");
    expectTrue(
      row?.querySelector(".nui-switch")?.getAttribute("data-state") === "checked",
      "the More contrast switch shows on",
    );
    const track = row?.querySelector(".nui-switch");
    if (track !== null && track !== undefined) {
      await holdsOnSwitchContrast(track, "Settings, More contrast on");
    }
    expectTrue(
      row?.textContent?.includes("stronger in light and dark") === true,
      "the row says what on does",
    );
    expectTrue(
      page.querySelector("[data-setting='precise'] .nui-switch")?.getAttribute("data-state") ===
        "checked",
      "the Precise selection switch beside it shows on",
    );
  },
};
export const ProjectHomeMoreContrast: Story<ScreenArgs> = {
  name: "Project home, More contrast on",
  args: { screen: "project", moreContrast: true },
  play: (context: PlayContext<ScreenArgs>) => {
    return holdsMoreContrast(context.canvasElement.ownerDocument, "Japan trip 2027");
  },
};
export const SettingsKeyboard = showsInRhythm(
  "settings-keyboard",
  "Settings, Keyboard",
  [
    "Single-key shortcuts",
    "Zoom to fit",
    "Sticky note",
  ],
  3,
);
export const SettingsKeyboardNoMatch: Story<ScreenArgs> = {
  name: "Settings, Keyboard, a search that matches nothing",
  args: { screen: "settings-keyboard" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const search = page.querySelector<HTMLInputElement>("input[aria-label='Search shortcuts']");
    expectTrue(search !== null, "the shortcut search is there");
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(search, "qqqqqq");
    search.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expectTrue(
      page.body.textContent?.includes("No shortcut matches that.") ?? false,
      "the page says nothing matched",
    );
    // The line sits in the search's Section, so the column is still Sections 48 apart.
    await checkSettingsRhythm(page, 2);
  },
};
export const SettingsEscape: Story<ScreenArgs> = {
  name: "Settings, Escape empties the search, then goes back",
  args: { screen: "settings-escape" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const search = page.querySelector<HTMLInputElement>(
      "input[aria-label='Search shortcuts']",
    );
    expectTrue(search !== null, "the shortcut search is there");
    if (search === null) return;
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    setter?.call(search, "zoom");
    search.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    // The first Escape empties the search and stays in Settings.
    await pressEscape(search);
    expectTrue(search.value === "", "Escape empties the search");
    expectTrue(
      page.body.textContent?.includes("Single-key shortcuts") ?? false,
      "still Settings",
    );
    // The next one, in the empty search, goes back to Home.
    await pressEscape(search);
    const text = page.body.textContent ?? "";
    expectTrue(!text.includes("Single-key shortcuts"), "Escape leaves Settings");
    expectTrue(text.includes("Trip budget"), "Home is back");
  },
};
export const HomeCardsCascade: Story<ScreenArgs> = {
  name: "Home, the board cards cascade in, one step apart",
  args: { screen: "project-previews" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await waitUntil(
      () => page.querySelectorAll("[data-cascade]").length >= 3,
      "the project's boards drawn as cards",
    );
    const cards = [...page.querySelectorAll<HTMLElement>("[data-cascade]")];
    const delays = cards.map((card) => parseFloat(getComputedStyle(card).animationDelay));
    // Each card starts one `duration-stagger` (50 ms) after the one before, from the first.
    delays.forEach((delay, place) =>
      expectNear(delay, place * 0.05, 0.001, `card ${place + 1} starts ${place * 50} ms in`)
    );
    for (const card of cards) {
      const look = getComputedStyle(card);
      expectTrue(look.animationName === "nui-card-cascade", "the card rises and fades in");
      expectNear(parseFloat(look.animationDuration), 0.26, 0.001, "over duration-entrance");
    }
  },
};
export const HomeCardsFadeTogether: Story<ScreenArgs> = {
  name: "Home, the board cards fade in together under reduced motion",
  args: { screen: "project-previews" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await withReducedMotion(async () => {
      await waitUntil(
        () => page.documentElement.hasAttribute("data-reduced-motion"),
        "the page marked for reduced motion",
      );
      const cards = [...page.querySelectorAll<HTMLElement>("[data-cascade]")];
      expectTrue(cards.length >= 3, "the project's boards are cards");
      for (const card of cards) {
        const look = getComputedStyle(card);
        expectTrue(
          look.animationName === "nui-card-cascade-fade",
          `a fade, no rise (${look.animationName}, root mark ${
            page.documentElement.getAttribute("data-reduced-motion")
          })`,
        );
        expectTrue(parseFloat(look.animationDelay) === 0, "no stagger");
      }
    });
  },
};
export const SettingsCrossFade: Story<ScreenArgs> = {
  name: "Settings, switching sections cross fades the column, and Back lines up with the rows",
  args: { screen: "settings-find" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const back = [...page.querySelectorAll("button")].find((button) =>
      button.textContent?.trim() === "Back"
    );
    const row = page.querySelector("[aria-current='page']");
    expectTrue(back !== undefined && row !== null, "Back and the current row are there");
    if (back === undefined || row === null) return;
    expectNear(
      back.getBoundingClientRect().left,
      row.getBoundingClientRect().left,
      1,
      "Back's start edge equals the rows' start edge",
    );
    const first = page.querySelector("[data-settings-content]");
    expectTrue(first?.hasAttribute("data-swap") === false, "the first section is not faded in");
    const appearance = [...page.querySelectorAll("button, a, [role='link']")].find((item) =>
      item.textContent?.trim() === "Appearance"
    );
    expectTrue(appearance !== undefined, "the Appearance section is listed");
    if (appearance instanceof HTMLElement) appearance.click();
    await waitUntil(
      () => page.querySelector("[data-settings-content][data-swap]") !== null,
      "the next section's column",
    );
    const column = page.querySelector("[data-settings-content][data-swap]");
    expectTrue(column !== null, "the column");
    if (column === null) return;
    const look = getComputedStyle(column);
    expectTrue(look.animationName === "nui-settings-swap", "the column cross fades in");
    expectNear(parseFloat(look.animationDuration), 0.16, 0.001, "over duration-swap");
  },
};
export const SidebarRowsPressed: Story<ScreenArgs> = {
  name: "Settings, a pressed sidebar row, current or not, takes the pressed fill",
  args: { screen: "settings-find" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await waitUntil(
      () => page.querySelector(".nui-sidebar-group__thumb") !== null,
      "the ground under the current row",
    );
    // The fill a press asks for, as the page resolves the token.
    const probe = page.createElement("div");
    probe.style.background = "var(--accent-on-ground-pressed)";
    page.body.append(probe);
    const pressed = getComputedStyle(probe).backgroundColor;
    probe.remove();
    const rows = [...page.querySelectorAll<HTMLElement>(".nui-sidebar-item")];
    const current = rows.find((row) => row.dataset["state"] === "active");
    const other = rows.find((row) => row.dataset["state"] !== "active");
    expectTrue(current !== undefined && other !== undefined, "a current row and another row");
    for (const row of [current, other]) {
      if (row === undefined) continue;
      // A held key marks the row as a held press does.
      row.setAttribute("data-key-press", "true");
      await new Promise((resolve) => setTimeout(resolve, 200));
      expectTrue(
        getComputedStyle(row).backgroundColor === pressed,
        `a pressed ${row.dataset["state"]} row takes accent-on-ground-pressed (${
          getComputedStyle(row).backgroundColor
        } against ${pressed})`,
      );
      row.removeAttribute("data-key-press");
      // The fill fades out over duration-fast; the picture is taken once it has settled.
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  },
};
/**
 * Tells the Home a story changes what to change with its boards.
 */
function changeBoards(page: Document, detail: Record<string, unknown>): void {
  page.dispatchEvent(new CustomEvent("story-boards", { detail }));
}

export const HomeBoardsAddedAndRemoved: Story<ScreenArgs> = {
  name: "Home, a board added scales in, one removed leaves and its neighbors glide",
  args: { screen: "project-changing" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await waitUntil(() => page.querySelectorAll("[data-entry]").length >= 2, "the boards");
    changeBoards(page, { add: true });
    await waitUntil(
      () => page.querySelector("[data-added]") !== null,
      "the new board marked added",
    );
    const added = page.querySelector("[data-added]");
    expectTrue(
      getComputedStyle(added ?? page.body).animationName === "nui-board-added",
      "an added board scales and fades in",
    );
    await waitUntil(
      () => page.querySelector("[data-added]") === null,
      "the mark gone after its beat",
    );
    // Once it has settled the board stays: it never falls back to the cascade's start (opacity 0
    // and a delay) when its mark goes (the state alone passes while the card flashes).
    const settled = performance.now();
    while (performance.now() - settled < 1000) {
      const card = added ?? page.body;
      expectEqual(
        getComputedStyle(card).opacity,
        "1",
        "the added board stays drawn after it settles",
      );
      expectEqual(getComputedStyle(card).animationName, "none", "no animation restarts on it");
      await animationFrames(1);
    }
    // A removed board is held and inert while it fades out, then its place closes and the rest glide.
    // The first board on screen goes, so the ones after it have a place to close up: the last
    // board going would move nobody.
    const first = page.querySelector("[data-virtual-rows] [data-entry]")?.getAttribute(
      "data-entry",
    );
    expectTrue(typeof first === "string", "a first board on screen");
    changeBoards(page, { remove: first ?? BOARD.id });
    await waitUntil(
      () => page.querySelector("[data-leaving]") !== null,
      "the removed board leaving",
    );
    const leaving = page.querySelector("[data-leaving]");
    expectTrue(leaving?.hasAttribute("inert") === true, "a leaving board takes no press");
    expectTrue(
      getComputedStyle(leaving ?? page.body).animationName === "nui-board-leave",
      "a removed board fades out",
    );
    // Every glide a card is given from now to well after the hold ends, told apart by identity.
    const glides = new Map<Element, Set<Animation>>();
    const watch = () => {
      for (const card of page.querySelectorAll("[data-entry]")) {
        for (const motion of card.getAnimations()) {
          if (motion instanceof CSSAnimation || motion instanceof CSSTransition) continue;
          glides.set(card, (glides.get(card) ?? new Set()).add(motion));
        }
      }
    };
    // Only when the hold ends do the others close up, and then they glide once.
    const waited = performance.now();
    while (performance.now() - waited < 1500) {
      watch();
      await animationFrames(1);
    }
    const said = [...glides].map(([card, set]) => `${card.getAttribute("data-entry")}:${set.size}`);
    expectTrue(
      glides.size > 0,
      `the neighbors gliding into the place: ${said}; leaving ${
        page.querySelectorAll("[data-leaving]").length
      }`,
    );
    expectTrue(
      [...glides.values()].every((set) => set.size === 1),
      `exactly one glide for each neighbor card: ${said}`,
    );
    await waitUntil(() => page.querySelector("[data-leaving]") === null, "the removed board gone");
  },
};
export const HomeSortThenRemove: Story<ScreenArgs> = {
  name:
    "Home, a board removed after a sort is held where it is on screen and its neighbors glide once",
  args: { screen: "project-changing" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    try {
      const onScreen = () =>
        [...page.querySelectorAll("[data-virtual-rows] [data-entry]")].map((card) =>
          card.getAttribute("data-entry") ?? ""
        );
      await waitUntil(() => onScreen().length >= 2, "the boards");
      const opened = onScreen();
      changeBoards(page, { stamp: true });
      // Last changed is chosen the way a person does: the Sort Select, then its row.
      const sort = page.querySelector<HTMLButtonElement>("[role='combobox'][aria-label='Sort']");
      expectTrue(sort instanceof HTMLButtonElement, "the Sort Select");
      sort?.click();
      await waitUntil(() => page.querySelector("[role='option']") !== null, "the Sort list");
      const row = [...page.querySelectorAll<HTMLElement>("[role='option']")].find((one) =>
        one.textContent?.trim() === "Last changed"
      );
      expectTrue(row instanceof HTMLElement, "the Last changed row");
      row?.click();
      await new Promise((resolve) => setTimeout(resolve, 700));
      const sorted = onScreen();
      expectTrue(
        sorted.join() !== opened.join(),
        `the sort moved the boards: ${opened} then ${sorted}`,
      );
      // The first board on screen is removed: it is held in the place it has on screen.
      const first = sorted[0] ?? "";
      changeBoards(page, { remove: first });
      await waitUntil(
        () => page.querySelector("[data-leaving]") !== null,
        "the removed board leaving",
      );
      expectEqual(onScreen().join(), sorted.join(), "the held board sits where it was on screen");
      const glides = new Map<Element, Set<Animation>>();
      const began = performance.now();
      while (performance.now() - began < 1500) {
        for (const card of page.querySelectorAll("[data-entry]")) {
          for (const motion of card.getAnimations()) {
            if (motion instanceof CSSAnimation || motion instanceof CSSTransition) continue;
            glides.set(card, (glides.get(card) ?? new Set()).add(motion));
          }
        }
        await animationFrames(1);
      }
      const said = [...glides].map(([card, set]) =>
        `${card.getAttribute("data-entry")}:${set.size}`
      );
      expectTrue(glides.size > 0, `the neighbors glide: ${said}`);
      expectTrue(
        [...glides.values()].every((set) => set.size === 1),
        `one glide for each neighbor card: ${said}`,
      );
    } finally {
      // The sort is kept in the page's store; a reused page starts the next play on the default,
      // whether this one passed or not.
      useHomeChoice.setState({ vault: null, chosen: HOME_DEFAULTS });
    }
  },
};
export const HomeProjectSwitch: Story<ScreenArgs> = {
  name: "Home, switching projects shows only the new project's boards and its cascade plays once",
  args: { screen: "project-changing" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    try {
      await waitUntil(() => page.querySelectorAll("[data-entry]").length >= 2, "the boards");
      changeBoards(page, { work: true });
      await animationFrames(3);
      // The navigation panel owns the project list now; the story makes the pick it makes.
      // Every animation that starts from now on is counted by the card's wrapper and its name.
      const started = new Map<Element, string[]>();
      const count = (event: Event) => {
        if (!(event instanceof AnimationEvent) || !(event.target instanceof Element)) return;
        started.set(event.target, [...(started.get(event.target) ?? []), event.animationName]);
      };
      page.addEventListener("animationstart", count, true);
      useHomeProject.getState().choose(APP.vault?.id ?? null, WORK.id);
      await waitUntil(
        () => page.querySelector("[data-virtual-rows] [data-entry='10@1']") !== null,
        "the new project's boards",
      );
      // The listing comes in two steps: a third board arrives as the first two draw.
      changeBoards(page, { workMore: true });
      // Over the whole cascade and the time a held list would take to drop, only the new project's
      // boards are there, none leaves or is marked added by the switch, and nothing fades in twice.
      const mine = new Set(["10@1", "11@1", "12@1"]);
      const began = performance.now();
      while (performance.now() - began < 1500) {
        const ids = [...page.querySelectorAll("[data-virtual-rows] [data-entry]")].map((card) =>
          card.getAttribute("data-entry") ?? ""
        );
        expectTrue(
          ids.length >= 2 && ids.every((id) => mine.has(id)),
          `only the new project's boards: ${ids}`,
        );
        expectEqual(page.querySelectorAll("[data-leaving]").length, 0, "nothing held");
        await animationFrames(1);
      }
      page.removeEventListener("animationstart", count, true);
      // The cascade played for the boards drawn first, once each, and not for one that came later.
      const played = [...started.values()].map((names) =>
        names.filter((name) => name === "nui-card-cascade").length
      );
      expectTrue(played.every((times) => times <= 1), `a card's cascade played twice: ${played}`);
      expectTrue(
        played.filter((times) => times === 1).length >= 2,
        `the cascade played: ${played}`,
      );
      for (const card of page.querySelectorAll("[data-virtual-rows] [data-entry]")) {
        const wrapper = card.parentElement ?? card;
        expectEqual(
          getComputedStyle(wrapper).opacity,
          "1",
          "every card is drawn when it has settled",
        );
      }
    } finally {
      // The pick is kept in the page's store; a reused page starts the next play with none.
      useHomeProject.setState({ vault: null, chosen: undefined });
    }
  },
};

export const HomeCascadeAfterFilter: Story<ScreenArgs> = {
  name: "Home, a filter turned on and off as Home opens leaves every card drawn",
  args: { screen: "project-changing" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await waitUntil(
      () => page.querySelectorAll("[data-virtual-rows] [data-entry]").length >= 2,
      "the boards",
    );
    const chip = [...page.querySelectorAll("button")].find((button) =>
      button.textContent?.trim() === "Starred only"
    );
    expectTrue(chip instanceof HTMLElement, "the Starred only chip");
    if (!(chip instanceof HTMLElement)) return;
    // Turned on and off at once: a board leaves and returns while the cascade may still play.
    chip.click();
    await new Promise((resolve) => setTimeout(resolve, 80));
    chip.click();
    const began = performance.now();
    while (performance.now() - began < 1500) await animationFrames(1);
    const cards = [...page.querySelectorAll("[data-virtual-rows] [data-entry]")];
    expectTrue(cards.length >= 2, "both boards are back");
    for (const card of cards) {
      const wrapper = card.parentElement ?? card;
      expectEqual(getComputedStyle(wrapper).opacity, "1", "no card is left faded out");
      expectEqual(getComputedStyle(wrapper).animationName, "none", "no animation is left running");
    }
  },
};
export const HomeBoardsUnderReducedMotion: Story<ScreenArgs> = {
  name: "Home, under reduced motion an added board fades in and a removed one is gone at once",
  args: { screen: "project-changing" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await withReducedMotion(async () => {
      await waitUntil(
        () => page.documentElement.hasAttribute("data-reduced-motion"),
        "the page marked for reduced motion",
      );
      await waitUntil(() => page.querySelectorAll("[data-entry]").length >= 2, "the boards");
      changeBoards(page, { add: true });
      await waitUntil(() => page.querySelector("[data-added]") !== null, "the board marked added");
      expectTrue(
        getComputedStyle(page.querySelector("[data-added]") ?? page.body).animationName ===
          "nui-board-added-fade",
        "a fade, no scale",
      );
      changeBoards(page, { remove: BOARD.id });
      await waitUntil(
        () => page.querySelector(`[data-entry="${BOARD.id}"]`) === null,
        "the removed board gone at once",
      );
      expectTrue(page.querySelector("[data-leaving]") === null, "none held to leave");
    });
  },
};
export const SettingsRowSlides: Story<ScreenArgs> = {
  name: "Settings, the current row's ground slides to the next row",
  args: { screen: "settings-find" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const thumb = () => page.querySelector<HTMLElement>(".nui-sidebar-group__thumb");
    await waitUntil(() => thumb() !== null, "the ground under the current row");
    const first = thumb()?.style.transform ?? "";
    const look = getComputedStyle(thumb() ?? page.body);
    expectNear(parseFloat(look.transitionDuration), 0.2, 0.001, "it slides over duration-base");
    const appearance = [...page.querySelectorAll("button, a, [role='link']")].find((item) =>
      item.textContent?.trim() === "Appearance"
    );
    if (appearance instanceof HTMLElement) appearance.click();
    await waitUntil(() => (thumb()?.style.transform ?? "") !== first, "the ground moved on");
    // The row it moved to is the current one, drawn with no fill of its own while the ground is there.
    const current = page.querySelector(".nui-sidebar-item[data-state='active']");
    expectTrue(current?.textContent?.includes("Appearance") === true, "the current row");
    expectTrue(
      getComputedStyle(current ?? page.body).backgroundColor === "rgba(0, 0, 0, 0)",
      "the row's own fill is the ground's while it is there",
    );
  },
};
export const SettingsRowJumpsReduced: Story<ScreenArgs> = {
  name: "Settings, the current row's ground jumps under reduced motion",
  args: { screen: "settings-find" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await withReducedMotion(async () => {
      await waitUntil(
        () => page.documentElement.hasAttribute("data-reduced-motion"),
        "the page marked for reduced motion",
      );
      await waitUntil(
        () => page.querySelector(".nui-sidebar-group__thumb") !== null,
        "the ground under the current row",
      );
      const thumb = page.querySelector(".nui-sidebar-group__thumb");
      expectTrue(
        parseFloat(getComputedStyle(thumb ?? page.body).transitionDuration) === 0,
        "no slide under reduced motion",
      );
    });
  },
};
export const SettingsFindByName: Story<ScreenArgs> = {
  name: "Settings, Find a setting jumps to the Scroll wheel and flashes it",
  args: { screen: "settings-find" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const field = await typeIntoFindSetting(page, "wheel");
    // The sidebar lists only the sections with a match, and the matching row is outlined.
    const items = [
      ...page.querySelectorAll("nav [data-slot='sidebar-item'], nav .nui-sidebar__item"),
    ];
    expectTrue(items.length > 0, "the sidebar still lists a section");
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await waitUntil(
      () => page.querySelector("[data-setting='wheel'][data-flash]") !== null,
      "the Scroll wheel row flashed",
    );
    expectTrue(
      page.querySelector("[data-setting='wheel']")?.closest("[data-settings-content]") !== null,
      "the row is in Keyboard's column",
    );
    // The flash is for `duration-flash` and then goes.
    await waitUntil(
      () => page.querySelector("[data-setting][data-flash]") === null,
      "the flash gone",
    );
  },
};
export const SettingsFindNothing: Story<ScreenArgs> = {
  name: "Settings, Find a setting with no match, and Escape empties it",
  args: { screen: "settings-find" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const field = await typeIntoFindSetting(page, "zzzz");
    expectTrue(
      page.body.innerText.includes("No setting matches that."),
      "the field says nothing matches",
    );
    await pressEscape(field);
    expectTrue(field.value === "", "Escape empties the field");
    expectTrue(
      !page.body.innerText.includes("No setting matches that."),
      "the sentence is gone with the words",
    );
  },
};
export const SettingsFindUnderReducedMotion: Story<ScreenArgs> = {
  name: "Settings, the found row flashes with no fade under reduced motion",
  args: { screen: "settings-find" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await withReducedMotion(async () => {
      const field = await typeIntoFindSetting(page, "theme");
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await waitUntil(
        () => page.querySelector("[data-setting='theme'][data-flash]") !== null,
        "the Theme row flashed",
      );
      const row = page.querySelector("[data-setting='theme']");
      expectTrue(row !== null, "the row");
      if (row === null) return;
      expectTrue(
        getComputedStyle(row).transitionDuration === "0s",
        "no fade under reduced motion",
      );
    });
  },
};
export const SettingsAgents = showsInRhythm("settings-agents", "Settings, Agents", [
  // The agents added by name (#1558): none yet, and the button that adds one.
  "No agent yet. Add one to let it work in this vault.",
  "Add agent",
], 2);
export const SettingsAgentsMoved: Story<ScreenArgs> = {
  name: "Settings, Agents, the address is on another port",
  args: { screen: "settings-agents-moved" },
  play: (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const text = page.body.textContent ?? "";
    // The address really in use is shown with a calm line under it, never a warning.
    expectTrue(text.includes("http://127.0.0.1:47330/mcp"), "the address in use");
    expectTrue(text.includes("Another program is using the usual port"), "why it moved");
    expectTrue(text.includes("An agent you set up earlier needs this new address"), "who needs it");
    expectTrue(!text.includes("47321"), "the usual address is never shown");
    expectTrue(!text.includes("connect right now"), "it is not a warning");
    // The line sits below the page's fold, so it is brought into view for the picture.
    page.querySelector("[role='note']")?.scrollIntoView({ block: "end" });
    return Promise.resolve();
  },
};
export const SettingsAgentsUnavailable = shows(
  "settings-agents-unavailable",
  "Settings, Agents, the address could not open",
  ["Agents can't connect right now", "another app is using its port"],
);
export const SettingsNumbers = shows(
  "settings-numbers",
  "Settings, Notes and numbers",
  [
    "Exchange rates",
    "never goes online for rates",
  ],
);
export const SettingsNumbersHeld: Story<ScreenArgs> = {
  name: "Settings, Numbers held back",
  args: { screen: "settings-numbers-held" },
  play: (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument.body.textContent ?? "";
    expectTrue(page.includes("Language"), "the General section opens in its place");
    expectTrue(!page.includes("Notes and numbers"), "the sidebar lists no Numbers");
    expectTrue(!page.includes("Exchange rates"), "no exchange rates switch");
    expectTrue(!page.includes("Storage"), "a shipped build lists no Storage");
    return Promise.resolve();
  },
};
export const SettingsNumbersOn = shows(
  "settings-numbers-on",
  "Settings, exchange rates on",
  [
    "Exchange rates",
    "Rates for",
    "October 6, 2026",
    "Last checked",
    "Last download failed",
    "The rates service did not answer.",
  ],
);
export const SettingsPrivacy = shows("settings-privacy", "Settings, Privacy", [
  "Link previews",
  "never goes online for a link",
  "Check for updates",
  "Once a day at most",
]);
export const SettingsUpdatesOff = shows(
  "settings-updates-off",
  "Settings, Check for updates off",
  ["Check for updates", "never asks whether a newer version exists"],
);
export const SettingsPrivacyOn = shows(
  "settings-privacy-on",
  "Settings, Link previews on",
  ["Link previews", "see your network address"],
);
export const SettingsVault = showsInRhythm("settings-vault", "Settings, Vault", [
  "My vault",
  "Show in File Explorer",
  "Keep every change for",
  "30 days",
  "Forever",
], 4);
export const SettingsVaultRemoveAsks: Story<ScreenArgs> = {
  name: "Settings, Vault, Remove from list asks first",
  args: { screen: "settings-vault" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const remove = [...page.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent?.trim() === "Remove from this device's list",
    );
    expectTrue(
      remove !== undefined,
      "Settings offers Remove from this device's list",
    );
    remove?.click();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const text = page.body.textContent ?? "";
    expectTrue(
      text.includes("Remove My vault from this list?"),
      "the confirmation names it",
    );
    expectTrue(
      text.includes("forgets it on this device only"),
      "and says only this device",
    );
    await expectFocusOnCancel(page, "Remove");
  },
};
export const SettingsVaultRefused: Story<ScreenArgs> = {
  name: "Settings, Vault, a history change refused",
  args: { screen: "settings-vault-refused" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const forever = [...page.querySelectorAll<HTMLButtonElement>("button")]
      .find((button) => button.textContent?.trim() === "Forever");
    expectTrue(forever !== undefined, "the control offers Forever");
    forever?.click();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const text = page.body.textContent ?? "";
    expectTrue(text.includes("the vault is read-only"), "the refusal says why");
    const chosen = [
      ...page.querySelectorAll("[aria-checked='true'], [aria-pressed='true']"),
    ]
      .map((element) => element.textContent?.trim());
    expectTrue(chosen.includes("30 days"), "the core's value is back");
  },
};
export const SettingsAbout = shows("settings-about", "Settings, About", [
  "0.3.0",
  "https://github.com/LiamRiddell/Notorious/tree/v0.3.0",
]);
export const SettingsAboutLicenses: Story<ScreenArgs> = {
  name: "Settings, About, open source licenses",
  args: { screen: "settings-about-open-source" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const button = (label: string) =>
      [...page.querySelectorAll<HTMLButtonElement>("button")]
        .find((candidate) => candidate.textContent?.trim() === label);
    const licenses = button("Open source licenses");
    expectTrue(licenses !== undefined, "About offers Open source licenses");
    licenses?.click();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const text = page.body.textContent ?? "";
    expectTrue(text.includes("Third-party notices"), "the sheet heads the notices");
    expectTrue(text.includes("GNU AFFERO GENERAL PUBLIC LICENSE"), "and shows the license");
    expectTrue(text.includes("npm:react@19.2.0"), "and every package");
    button("Done")?.click();
    // The sheet leaves over one motion beat before it is gone.
    for (
      let tries = 0;
      tries < 40 && (page.body.textContent ?? "").includes("Third-party notices");
      tries++
    ) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expectTrue(
      !(page.body.textContent ?? "").includes("Third-party notices"),
      "Done closes the sheet",
    );
  },
};
export const SettingsAboutCrashReports: Story<ScreenArgs> = {
  name: "Settings, About, crash reports",
  args: { screen: "settings-about-open-source" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    // The row reads the log once the second script's screens are in hand.
    for (let tries = 0; tries < 40 && !(page.body.textContent ?? "").includes("3 on"); tries++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const text = page.body.textContent ?? "";
    expectTrue(text.includes("Crash reports"), "About has the Crash reports row");
    expectTrue(text.includes("3 on this computer"), "with the count the log keeps");
    expectTrue(text.includes("Nothing is sent anywhere."), "and says nothing is sent");
    const clear = [...page.querySelectorAll<HTMLButtonElement>("button")]
      .find((candidate) => candidate.textContent?.trim() === "Clear");
    expectTrue(clear !== undefined, "and offers Clear");
  },
};
export const SettingsAboutSourceUnopened: Story<ScreenArgs> = {
  name: "Settings, About, the browser did not open the source",
  args: { screen: "settings-about-open-source" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const source = [...page.querySelectorAll<HTMLButtonElement>("button")]
      .find((candidate) => candidate.textContent?.trim() === "Open the source code");
    expectTrue(source !== undefined, "About offers the source code");
    source?.click();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const text = page.body.textContent ?? "";
    expectTrue(text.includes("Couldn't open the browser"), "About says the browser did not open");
    expectTrue(
      text.includes("https://github.com/LiamRiddell/Notorious/tree/v0.3.0"),
      "and the address stays written out",
    );
  },
};

export const HomeLastBoardLeaves: Story<ScreenArgs> = {
  name: "Home, the last board removed fades out before the empty state, which takes the keyboard",
  args: { screen: "project-changing" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await waitUntil(() => page.querySelectorAll("[data-entry]").length >= 2, "the boards");
    changeBoards(page, { remove: BOARD.id });
    changeBoards(page, { remove: STARRED.id });
    // The held boards are still drawn, leaving, while the empty state waits for its turn.
    await waitUntil(() => page.querySelector("[data-leaving]") !== null, "the last boards leaving");
    expectTrue(
      !(context.canvasElement.textContent ?? "").includes("No boards yet"),
      "the empty state waits for the exit",
    );
    await waitUntil(
      () => (context.canvasElement.textContent ?? "").includes("No boards yet"),
      "the empty state",
    );
    await waitUntil(
      () => page.activeElement?.textContent?.includes("New board") === true,
      "the keyboard on New board",
    );
  },
};

export const HomeSaysItsChanges: Story<ScreenArgs> = {
  name: "Home says a board added, Starred only and a removal in its status line",
  args: { screen: "project-changing" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await waitUntil(() => page.querySelectorAll("[data-entry]").length >= 2, "the boards");
    const region = () =>
      context.canvasElement.querySelector("[role='status'][aria-live='polite'].sr-only");
    expectTrue(region() instanceof HTMLElement, "a polite status line that is always there");
    changeBoards(page, { add: true });
    await waitUntil(() => region()?.textContent === "Fresh board added.", "the added board said");
    changeBoards(page, { remove: FRESH_BOARD.id });
    await waitUntil(() => region()?.textContent === "Fresh board removed.", "the removal said");
    const chip = [...page.querySelectorAll("button")].find((button) =>
      button.textContent?.trim() === "Starred only"
    );
    expectTrue(chip instanceof HTMLElement, "the Starred only chip");
    if (chip instanceof HTMLElement) chip.click();
    await waitUntil(
      () => region()?.textContent?.startsWith("Showing starred boards only.") === true,
      "Starred only said",
    );
    if (chip instanceof HTMLElement) chip.click();
    await waitUntil(
      () => region()?.textContent?.startsWith("Showing all boards.") === true,
      "all boards said",
    );
    // Whatever the play did, the page's kept choice goes back to the default for the next play.
    useHomeChoice.setState({ vault: null, chosen: HOME_DEFAULTS });
  },
};

/**
 * The Export dialog in a window of 800 by 600 (#3146, pitfall P9). Its picture is compared, its
 * baselines taken twice in both themes and looked at.
 */
export const ExportBoardSmallWindow: Story<ScreenArgs> = {
  ...ExportBoard,
  name: "Export a board, window 800 by 600",
  parameters: { screenSize: "small" },
};

/**
 * The Export dialog in a 1200 by 900 window at 200 percent zoom (#3146). Compared like the one above.
 */
export const ExportBoardZoomed: Story<ScreenArgs> = {
  ...ExportBoard,
  name: "Export a board, window zoom 200 percent",
  parameters: { screenSize: "zoomed" },
};
