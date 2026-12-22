/**
 * @module
 * Home beside the navigation panel, end to end (ADR-0565): the panel is Home's one sidebar, so what
 * it asks of Home is checked on the two together, in both themes. A right press, the menu key,
 * Shift+F10 and the More button on a project row each open that project's menu on Home (Rename,
 * Delete project); the Recently deleted row lists what was removed with Restore; the vault name's
 * Export vault opens the export dialog. Each runs with the accessibility check.
 */
import { useLayoutEffect } from "react";
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { useMainMenuStandIn } from "../../../storybook/harness/mainMenuStandIn.tsx";
import { PANEL_STORY_FRAME_HEIGHT } from "../../../storybook/harness/panelStoryFrame.ts";
import { waitUntil } from "../../../storybook/harness/editSteps.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { NavigationPanel } from "../src/navigationPanel.tsx";
import { useNavStore } from "../src/navStore.ts";
import { useAppStore } from "../src/store/appStore.ts";
import type { AppSnapshot, TreeEntry } from "../src/types.ts";
import { VaultHome } from "../src/vaultHome/vaultHome.tsx";

const VAULT = { id: "01JB8Q00000000000000000VLT", name: "My vault", path: "C:\\Vaults\\v" };

const TREE: readonly TreeEntry[] = [
  { id: "1@1", kind: "project", name: "Japan trip 2027", parent: null, index: 0, documentId: null },
  {
    id: "2@1",
    kind: "board",
    name: "Budget",
    parent: "1@1",
    index: 0,
    documentId: "01JB8Q0000000000000000BDG",
  },
  { id: "3@1", kind: "project", name: "Alpha launch", parent: null, index: 1, documentId: null },
];

const SNAPSHOT: AppSnapshot = {
  vault: VAULT,
  entries: [...TREE],
  recent: [],
  defaultLocation: "C:\\Vaults",
  person: "Sam",
  removed: [{
    id: "r1",
    removedAt: "2026-12-06T09:00:00.000Z",
    kind: "board",
    name: "Old sketch",
    parent: null,
    boards: 1,
  }],
  preferences: { launch: "last", theme: "system", language: "auto" },
  agentEndpoint: null,
  version: "0.3.0",
};

/**
 * The entries Home was asked to delete, in order.
 */
const REMOVALS: string[] = [];

/**
 * The panel and Home on the one vault, the way the window lays them out.
 */
function HomeWithPanelStory() {
  const mainMenu = useMainMenuStandIn();
  const app = useAppStore((state) => state.app);
  useLayoutEffect(() => {
    useAppStore.getState().setApp(SNAPSHOT);
    useNavStore.setState({ recent: [], intent: null });
  }, []);
  return (
    <div
      className="nui-app nui-root"
      style={{ height: PANEL_STORY_FRAME_HEIGHT, position: "relative" }}
    >
      {mainMenu.menu}
      <div className="nui-dock" data-mode="docked" style={{ height: "100%" }}>
        <div className="nui-dock__slot" data-flow>
          <NavigationPanel
            mode="docked"
            onClose={() => {}}
            onMainMenu={mainMenu.open}
            onBoardMenu={() => {}}
          />
        </div>
        <div className="nui-dock__content">
          {app === null ? null : (
            <VaultHome
              app={app}
              actions={{
                createProject: () => Promise.resolve(null),
                createBoard: () => Promise.resolve(),
                rename: () => Promise.resolve(),
                remove: (entry) => {
                  REMOVALS.push(entry);
                  return Promise.resolve(null);
                },
                restore: () => Promise.resolve(),
                openBoard: () => {},
                closeVault: () => {},
                exportScope: () =>
                  Promise.resolve({ written: ["Budget.canvas"], folder: "C:\\Exports" }),
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}

const meta: StoryMeta<Record<string, never>> = {
  title: "App/Navigation panel/With Home",
  render: () => <HomeWithPanelStory />,
  args: {},
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The project row's button in the panel, once the rows are drawn.
 */
async function projectRow(): Promise<HTMLElement> {
  await waitUntil(() => document.querySelector("[data-entry='1@1']") !== null, "the project row");
  const part = document.querySelector<HTMLElement>("[data-entry='1@1']");
  const target = part instanceof HTMLButtonElement ? part : part?.querySelector("button");
  if (!(target instanceof HTMLElement)) throw new Error("the project row has no button");
  return target;
}

/**
 * The words of the menu items open now.
 */
function menuWords(): string[] {
  return [...document.querySelectorAll("[role='menuitem']")].map((item) => item.textContent ?? "");
}

/**
 * Waits for a project's menu on Home: Rename and Delete project, with the project's own page shown.
 */
async function expectProjectMenu(how: string): Promise<void> {
  await waitUntil(() => menuWords().some((word) => word.startsWith("Delete project")), how);
  expectTrue(menuWords().some((word) => word.startsWith("Rename")), `${how}: Rename`);
  // Home's page names the project the menu is for (the panel has it as a row only).
  const page = document.querySelector("[aria-label='Home']");
  expectTrue(
    (page?.textContent ?? "").includes("Japan trip 2027"),
    `${how}: Home shows the project`,
  );
}

/**
 * Closes the open menu with Escape and waits for it to go.
 */
async function closeMenu(): Promise<void> {
  // The open menu holds the keyboard (autoFocus), so Escape goes where the person would press it.
  (document.activeElement ?? document.body).dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
  );
  await waitUntil(() => menuWords().length === 0, "the menu closed");
}

/**
 * A right press on a project row opens that project's menu on Home, at the pointer.
 */
export const RightPress: Story<Record<string, never>> = {
  name: "A right press on a project opens its menu",
  play: async () => {
    const row = await projectRow();
    row.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: 160,
        clientY: 120,
      }),
    );
    await expectProjectMenu("right press");
  },
};

/**
 * The menu key and Shift+F10 on a project row each open the same menu.
 */
export const MenuKeys: Story<Record<string, never>> = {
  name: "The menu key and Shift+F10 open a project's menu",
  play: async () => {
    const row = await projectRow();
    row.focus();
    // The browser sends its own contextmenu event after the key; Home is asked once, not twice.
    let asked = 0;
    const stop = useNavStore.subscribe((now, before) => {
      if (now.intent !== null && before.intent === null) asked += 1;
    });
    row.dispatchEvent(new KeyboardEvent("keydown", { key: "ContextMenu", bubbles: true }));
    row.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 0, clientY: 0 }),
    );
    await expectProjectMenu("menu key");
    expectEqual(asked, 1, "the menu key asks Home for the menu once");
    // A mouse right press just after the key is a real ask, never taken for the key's echo.
    row.dispatchEvent(new KeyboardEvent("keyup", { key: "ContextMenu", bubbles: true }));
    row.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: 40,
        clientY: 90,
      }),
    );
    await waitUntil(() => asked === 2, "the mouse right press asks again");
    stop();
    await closeMenu();
    row.focus();
    row.dispatchEvent(new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true }));
    await expectProjectMenu("Shift+F10");
  },
};

/**
 * The More button on a project row, named for it, opens the same menu without a right press, for a
 * mouse or a finger.
 */
export const MoreButton: Story<Record<string, never>> = {
  name: "A project's More button opens its menu",
  play: async () => {
    await projectRow();
    await waitUntil(
      () => document.querySelector("[aria-label='More actions for Japan trip 2027']") !== null,
      "the project's More button",
    );
    const more = document.querySelector<HTMLElement>(
      "[aria-label='More actions for Japan trip 2027']",
    );
    expectTrue(more?.getAttribute("aria-haspopup") === "menu", "it says it opens a menu");
    more?.click();
    await expectProjectMenu("More button");
  },
};

/**
 * Recently deleted, at the panel's foot, lists what was removed on Home; Export vault in the vault
 * name's menu opens the export dialog. Each intent reaches its result.
 */
export const RecentlyDeletedAndExport: Story<Record<string, never>> = {
  name: "Recently deleted and Export vault reach Home",
  play: async () => {
    const inFoot = () =>
      [...document.querySelectorAll<HTMLElement>(".nui-nav-panel__foot button")].find((button) =>
        (button.textContent ?? "").includes("Recently deleted")
      );
    await waitUntil(() => inFoot() !== undefined, "Recently deleted in the foot");
    const deleted = inFoot();
    expectTrue(deleted !== undefined, "Recently deleted is in the foot");
    deleted?.click();
    await waitUntil(
      () =>
        [...document.querySelectorAll("button")].some((button) =>
          (button.textContent ?? "").startsWith("Restore")
        ),
      "Recently deleted lists the removal with Restore",
    );
    const vault = document.getElementById("navigation-vault");
    vault?.click();
    await waitUntil(
      () => menuWords().some((word) => word.startsWith("Export vault")),
      "the vault menu",
    );
    const exportRow = [...document.querySelectorAll<HTMLElement>("[role='menuitem']")].find((
      item,
    ) => (item.textContent ?? "").startsWith("Export vault"));
    exportRow?.click();
    await waitUntil(() => document.querySelector("[role='dialog']") !== null, "the export dialog");
    expectEqual(
      (document.querySelector("[role='dialog']")?.textContent ?? "").includes("Export"),
      true,
      "the dialog is the export dialog",
    );
  },
};

/**
 * A choice in the project's menu reaches its result: Delete project asks Home to delete that
 * project, from the menu the panel's row opened.
 */
export const ChooseDeleteProject: Story<Record<string, never>> = {
  name: "Choosing Delete project from a row's menu deletes it",
  play: async () => {
    REMOVALS.length = 0;
    const row = await projectRow();
    row.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: 160,
        clientY: 120,
      }),
    );
    await expectProjectMenu("right press");
    const item = [...document.querySelectorAll<HTMLElement>("[role='menuitem']")].find((row) =>
      (row.textContent ?? "").startsWith("Delete project")
    );
    item?.click();
    await waitUntil(() => REMOVALS.includes("1@1"), "Home deleted the project the row named");
  },
};
