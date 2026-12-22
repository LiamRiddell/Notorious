/**
 * @module
 * The main menu's vault and window rows (#1380), in both themes: File's New vault and Open vault,
 * which open the launcher's dialogs over any screen, and Window's New window (Ctrl+Shift+N), which
 * shows the newest vault no window shows in a window of its own, with Open in new window listing
 * each such vault. With no vault to show, or no room for another window, New window is dimmed with
 * the reason under it. The plays walk the menu from the keyboard and check each row runs its
 * registered command.
 */
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { waitUntil } from "../../../storybook/harness/editSteps.ts";
import {
  holdsOnSwitchContrast,
  holdsSwitchContrast,
  resolved,
} from "../../../storybook/harness/moreContrastPlays.ts";
import { applyMoreContrast } from "../src/appearancePreferences.ts";
import { menuPanels, pressInMenu } from "../../../storybook/harness/menuPlays.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { type ReactNode, useEffect, useState } from "react";
import { ExplorerContext } from "../src/explorer.tsx";
import { FolderChooserContext } from "../src/folderField.tsx";
import { mainMenuEntries, type MainMenuState } from "../src/mainMenu.ts";
import { useNavStore, type VaultDialog } from "../src/navStore.ts";
import { newWindowChoice } from "../src/newWindow.ts";
import { PopupMenu } from "../src/overlays.tsx";
import type { VaultRecord } from "../src/types.ts";
import { VaultDialogs } from "../src/vaultDialogs.tsx";

/**
 * Which part a story draws: the main menu on Home with other vaults to show, on Home with every
 * vault open, with no vault open and no room for a window, or one of the vault dialogs.
 */
type Part =
  | "menu"
  | "menu-board"
  | "menu-all-open"
  | "menu-closed"
  | "menu-accessibility-on"
  | "new-vault"
  | "open-vault";

/**
 * The story's argument.
 */
interface PartArgs {
  readonly part: Part;
}

const RESEARCH = "01J0000000000000000000000A";
const PERSONAL = "01J0000000000000000000000B";
const ARCHIVE = "01J0000000000000000000000C";

/**
 * A vault on the recent list.
 */
function listed(id: string, name: string): VaultRecord {
  return { id, name, path: `C:\\Vaults\\${name}`, lastOpened: "2026-11-01T09:00:00.000Z" };
}

const RECENT = [
  listed(RESEARCH, "Research"),
  listed(PERSONAL, "Personal"),
  listed(ARCHIVE, "Archive 2025"),
];
const HERE = { id: RESEARCH, name: "Research", path: "C:\\Vaults\\Research" };

/**
 * What each row asked for, in order, for the plays to read.
 */
const NAVIGATED: string[] = [];

/**
 * What each board command row ran, in order, for the plays to read.
 */
const RAN: string[] = [];

/**
 * What each preference row asked the core to keep, in order, for the plays to read.
 */
const PREFERRED: string[] = [];

/**
 * The main menu for `state`, recording each navigation row it runs.
 */
function Menu(props: { readonly initial: MainMenuState }): ReactNode {
  const nothing = () => {};
  // The core keeps a preference and the page draws the menu again with the answer, as the app's
  // does; the menu holds the rows it opened with, so the submenu the switches are in stays open.
  const [state, setState] = useState(props.initial);
  return (
    <PopupMenu
      at={{ x: 8, y: 48 }}
      label="Main menu"
      hold
      entries={mainMenuEntries(state, {
        run: (command) => void RAN.push(command),
        settings: nothing,
        navigate: (command, input) =>
          void NAVIGATED.push(input === undefined ? command : `${command} ${input.vault}`),
        manageVaults: nothing,
        preference: (name, value) => {
          PREFERRED.push(`${name} ${value}`);
          setState((now) =>
            name === "alignment"
              ? { ...now, guides: value === "on" }
              : name === "singleKeys"
              ? { ...now, singleKeys: value === "on" }
              : name === "contrast"
              ? { ...now, contrast: value === "on" }
              : name === "precise"
              ? { ...now, precise: value === "on" }
              : now
          );
        },
        exit: nothing,
      })}
      onClose={nothing}
    />
  );
}

/**
 * A vault dialog the nav store opens, as File's row opens it; the folder dialog answers nothing.
 */
function Dialog(props: { readonly dialog: VaultDialog }): ReactNode {
  useEffect(() => {
    useNavStore.getState().setVaultDialog(props.dialog);
    return () => useNavStore.getState().setVaultDialog(null);
  }, [props.dialog]);
  return (
    <FolderChooserContext.Provider value={() => Promise.resolve(null)}>
      <VaultDialogs
        defaultLocation="C:\Users\Sam\Documents\Notorious"
        actions={{ createVault: () => Promise.resolve(), openVault: () => Promise.resolve() }}
      />
    </FolderChooserContext.Provider>
  );
}

/**
 * The part a story draws.
 */
function PartStory(props: PartArgs): ReactNode {
  // The menu of a device that kept More contrast on is drawn with the page's contrast policy on,
  // and the policy is told off again when the story goes.
  useEffect(() => {
    if (props.part !== "menu-accessibility-on") return;
    applyMoreContrast("on");
    return () => applyMoreContrast("off");
  }, [props.part]);
  const home = { vault: true, board: false, gridVisible: true, minimapVisible: true };
  const ready = newWindowChoice({
    vault: HERE,
    recent: RECENT,
    windows: { canOpen: true, elsewhere: [ARCHIVE] },
  });
  const allOpen = newWindowChoice({
    vault: HERE,
    recent: RECENT,
    windows: { canOpen: true, elsewhere: [PERSONAL, ARCHIVE] },
  });
  const closed = newWindowChoice({
    vault: null,
    recent: RECENT,
    windows: { canOpen: false, elsewhere: [] },
  });
  const body = props.part === "menu"
    ? <Menu initial={{ ...home, newWindow: ready }} />
    : props.part === "menu-board"
    ? <Menu initial={{ ...home, board: true, snapToGrid: false, newWindow: ready }} />
    : props.part === "menu-all-open"
    ? <Menu initial={{ ...home, newWindow: allOpen }} />
    : props.part === "menu-closed"
    ? <Menu initial={{ ...home, vault: false, newWindow: closed }} />
    : props.part === "menu-accessibility-on"
    ? <Menu initial={{ ...home, newWindow: ready, contrast: true, precise: true }} />
    : <Dialog dialog={props.part === "new-vault" ? "create" : "open"} />;
  return (
    <ExplorerContext.Provider value={() => {}}>
      <div className="nui-app nui-root" style={{ height: "100vh" }}>{body}</div>
    </ExplorerContext.Provider>
  );
}

/**
 * The stories' title and full-screen layout.
 */
const meta: StoryMeta<PartArgs> = {
  title: "App/Main menu vaults and windows",
  render: (args) => <PartStory {...args} />,
  args: { part: "menu" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The words of the row that has the keyboard, its key caps left out.
 */
function focusedRow(): string {
  const row = document.activeElement?.closest("[role^='menuitem']");
  return (row?.querySelector(".nui-menu__text")?.textContent ?? "").trim();
}

/**
 * The whole text of the open submenu's row named `label`, with its key caps and its reason.
 */
function rowText(label: string): string {
  const rows = [...(menuPanels()[1]?.querySelectorAll("[role^='menuitem']") ?? [])];
  const row = rows.find((item) =>
    (item.querySelector(".nui-menu__text")?.textContent ?? "").trim() === label
  );
  return (row?.textContent ?? "").replace(/\s+/g, " ").trim();
}

/**
 * Moves the keyboard down the top menu to `label` and opens its submenu.
 */
async function openSubmenu(label: string): Promise<void> {
  await waitUntil(() => focusedRow() === "File", "the keyboard on File");
  for (let step = 0; step < 8 && focusedRow() !== label; step++) await pressInMenu("ArrowDown");
  expectEqual(focusedRow(), label, `the keyboard on ${label}`);
  await pressInMenu("ArrowRight");
}

export const WindowNewWindow: Story<PartArgs> = {
  name: "Window, New window and Open in new window",
  args: { part: "menu" },
  play: async () => {
    NAVIGATED.length = 0;
    await openSubmenu("Window");
    await waitUntil(() => focusedRow() === "New window", "the keyboard on New window");
    expectTrue(/Ctrl[\s+]*Shift[\s+]*N$/.test(rowText("New window")), rowText("New window"));
    // Research is on screen here and Archive 2025 in another window: Personal alone is listed.
    await pressInMenu("ArrowDown");
    await pressInMenu("ArrowRight");
    await waitUntil(() => focusedRow() === "Personal", "the keyboard on Personal");
    expectEqual(menuPanels()[2]?.querySelectorAll("[role^='menuitem']").length, 1, "one vault");
    await pressInMenu("Enter");
    await waitUntil(() => NAVIGATED.length > 0, "the row ran its command");
    expectEqual(NAVIGATED.join(","), `app.nav.new_window ${PERSONAL}`, "Personal in a new window");
  },
};

export const WindowAllOpen: Story<PartArgs> = {
  name: "Window, every vault already open",
  args: { part: "menu-all-open" },
  play: async () => {
    await openSubmenu("Window");
    await waitUntil(() => menuPanels().length > 1, "Window open");
    const text = rowText("New window");
    expectTrue(text.includes("Every vault on your list is already open."), text);
    expectTrue(!text.includes("Open in new window"), "no list of vaults");
  },
};

export const FileNewAndOpenVault: Story<PartArgs> = {
  name: "File, New vault and Open vault",
  args: { part: "menu" },
  play: async () => {
    NAVIGATED.length = 0;
    await openSubmenu("File");
    await waitUntil(() => focusedRow() === "New board", "the keyboard on New board");
    await pressInMenu("ArrowDown");
    await pressInMenu("ArrowDown");
    expectEqual(focusedRow(), "New vault…", "two rows down is New vault");
    await pressInMenu("Enter");
    await waitUntil(() => NAVIGATED.length > 0, "the row ran its command");
    expectEqual(NAVIGATED.join(","), "app.nav.new_vault", "New vault runs app.nav.new_vault");
  },
};

export const ClosedVault: Story<PartArgs> = {
  name: "No vault open, and no room for a window",
  args: { part: "menu-closed" },
  play: async () => {
    await openSubmenu("File");
    await waitUntil(() => menuPanels().length > 1, "File open");
    for (const label of ["New vault…", "Open vault…", "Settings", "Exit"]) {
      expectTrue(rowText(label) !== "", `File has ${label}`);
    }
    expectEqual(rowText("New board"), "", "no New board without a vault");
    await pressInMenu("ArrowLeft");
    await openSubmenu("Window");
    await waitUntil(() => menuPanels().length > 1, "Window open");
    const text = rowText("New window");
    expectTrue(text.includes("Another window can't open right now."), text);
  },
};

export const PreferencesRows: Story<PartArgs> = {
  name: "Preferences, the wheel, smart guides and single keys",
  args: { part: "menu" },
  play: async () => {
    PREFERRED.length = 0;
    await openSubmenu("Preferences");
    await waitUntil(() => focusedRow() === "Scroll wheel", "the keyboard on Scroll wheel");
    // Smart guides and single keys start on, so each row is drawn checked.
    for (const label of ["Smart guides", "Single-key shortcuts"]) {
      const row = [...(menuPanels()[1]?.querySelectorAll("[role^='menuitem']") ?? [])]
        .find((item) =>
          (item.querySelector(".nui-menu__text")?.textContent ?? "").trim() === label
        );
      expectEqual(row?.getAttribute("aria-checked"), "true", `${label} is checked`);
    }
    await pressInMenu("ArrowDown");
    expectEqual(focusedRow(), "Smart guides", "the keyboard on Smart guides");
    await pressInMenu("Enter");
    await waitUntil(() => PREFERRED.length > 0, "the row kept its preference");
    expectEqual(PREFERRED.join(","), "alignment off", "Smart guides switches off");
    // A switch row keeps the menu open and flips its Switch in place (open question 33).
    expectEqual(menuPanels().length, 2, "the menu stays open after a switch");
    expectEqual(switchState("Smart guides"), "false", "its Switch shows off");
    await pressInMenu(" ");
    expectEqual(PREFERRED.join(","), "alignment off,alignment on", "Space flips it back");
    expectEqual(switchState("Smart guides"), "true", "its Switch shows on again");
    expectEqual(menuPanels().length, 2, "still open after two flips");
  },
};

/**
 * The `aria-checked` of the open submenu's switch row named `label`.
 */
function switchState(label: string): string | null {
  const row = [...(menuPanels()[1]?.querySelectorAll("[role='menuitemcheckbox']") ?? [])]
    .find((item) => (item.querySelector(".nui-menu__text")?.textContent ?? "").trim() === label);
  return row?.getAttribute("aria-checked") ?? null;
}

export const ViewSwitchesKeepTheMenuOpen: Story<PartArgs> = {
  name: "View, three switches in a row keep the menu open",
  args: { part: "menu-board" },
  play: async () => {
    RAN.length = 0;
    await openSubmenu("View");
    await waitUntil(() => menuPanels().length > 1, "View open");
    const switches = ["Snap to grid", "Minimap", "Comments"];
    for (const label of switches) {
      for (let step = 0; step < 14 && focusedRow() !== label; step++) {
        await pressInMenu("ArrowDown");
      }
      expectEqual(focusedRow(), label, `the keyboard on ${label}`);
      await pressInMenu("Enter");
    }
    expectEqual(
      RAN.join(","),
      "app.view.snap_to_grid,app.view.minimap,app.comments.toggle",
      "each switch ran its own command once",
    );
    expectEqual(menuPanels().length, 2, "the menu is still open after three switches");
    // Snap to grid started off and is now on; Minimap and Comments started on and are now off.
    expectEqual(
      switches.map(switchState).join(","),
      "true,false,false",
      "each Switch shows what was flipped",
    );
  },
};

export const AccessibilityRows: Story<PartArgs> = {
  name: "Accessibility, Reduce motion and the shortcuts",
  args: { part: "menu" },
  play: async () => {
    PREFERRED.length = 0;
    await openSubmenu("Accessibility");
    await waitUntil(() => focusedRow() === "Reduce motion", "the keyboard on Reduce motion");
    await pressInMenu("ArrowRight");
    await waitUntil(() => menuPanels().length > 2, "the choices open");
    expectEqual(focusedRow(), "Match system", "the keyboard on the first choice");
    await pressInMenu("ArrowDown");
    await pressInMenu("Enter");
    await waitUntil(() => PREFERRED.length > 0, "the choice was kept");
    expectEqual(PREFERRED.join(","), "motion on", "On keeps the motion preference");
  },
};

/**
 * Opens Accessibility and gives the keyboard to the row named `label` with real arrow presses.
 */
async function toAccessibilityRow(label: string): Promise<void> {
  await openSubmenu("Accessibility");
  await waitUntil(() => focusedRow() === "Reduce motion", "the keyboard on Reduce motion");
  for (let step = 0; step < 6 && focusedRow() !== label; step++) await pressInMenu("ArrowDown");
  expectEqual(focusedRow(), label, `the keyboard on ${label}`);
}

export const AccessibilitySwitches: Story<PartArgs> = {
  name: "Accessibility, More contrast and Precise selection flip in place",
  args: { part: "menu" },
  play: async () => {
    PREFERRED.length = 0;
    await toAccessibilityRow("More contrast");
    // Both start off, as a device that kept nothing: each row is a switch, drawn unchecked.
    expectEqual(switchState("More contrast"), "false", "More contrast starts off");
    expectEqual(switchState("Precise selection"), "false", "Precise selection starts off");
    await pressInMenu("Enter");
    await waitUntil(() => PREFERRED.length > 0, "the row kept its preference");
    expectEqual(PREFERRED.join(","), "contrast on", "More contrast switches on");
    // The menu stays open, the Switch shows on and the keyboard has not moved.
    expectEqual(menuPanels().length, 2, "the menu stays open after a switch");
    expectEqual(switchState("More contrast"), "true", "its Switch shows on");
    expectEqual(focusedRow(), "More contrast", "the keyboard is still on More contrast");
    await pressInMenu(" ");
    expectEqual(PREFERRED.join(","), "contrast on,contrast off", "Space flips it back");
    expectEqual(switchState("More contrast"), "false", "its Switch shows off again");
    expectEqual(focusedRow(), "More contrast", "the keyboard is still on More contrast");
    await pressInMenu("ArrowDown");
    expectEqual(focusedRow(), "Precise selection", "the keyboard moved on to Precise selection");
    await pressInMenu("Enter");
    expectEqual(PREFERRED.at(-1), "precise on", "Precise selection switches on");
    expectEqual(switchState("Precise selection"), "true", "its Switch shows on");
    expectEqual(menuPanels().length, 2, "still open after three flips");
    expectEqual(focusedRow(), "Precise selection", "the keyboard is still on Precise selection");
  },
};

/**
 * The Accessibility rows of a device that kept More contrast and Precise selection on, at rest: the
 * page's root is marked, both switches are drawn on, and the on track keeps its knob 3:1 apart.
 */
export const AccessibilityMoreContrastOn: Story<PartArgs> = {
  name: "Accessibility, More contrast on at rest",
  args: { part: "menu-accessibility-on" },
  play: async (context: PlayContext<PartArgs>) => {
    await openSubmenu("Accessibility");
    const page = context.canvasElement.ownerDocument;
    expectTrue(page.documentElement.hasAttribute("data-more-contrast"), "the root is marked");
    expectEqual(switchState("More contrast"), "true", "More contrast is drawn on");
    expectEqual(switchState("Precise selection"), "true", "Precise selection is drawn on");
    const on = [...(menuPanels()[1]?.querySelectorAll("[role='menuitemcheckbox']") ?? [])].find((
      item,
    ) => (item.querySelector(".nui-menu__text")?.textContent ?? "").trim() === "More contrast")
      ?.querySelector(".nui-switch");
    expectTrue(on !== null && on !== undefined, "the More contrast row draws its switch");
    if (on !== null && on !== undefined) {
      await holdsOnSwitchContrast(on, "Main menu, More contrast");
    }
  },
};

export const AccessibilitySwitchesKeptOn: Story<PartArgs> = {
  name: "Accessibility, both kept on show their switches on and flip off",
  args: { part: "menu-accessibility-on" },
  play: async () => {
    PREFERRED.length = 0;
    await toAccessibilityRow("More contrast");
    expectEqual(switchState("More contrast"), "true", "More contrast is drawn on");
    expectEqual(switchState("Precise selection"), "true", "Precise selection is drawn on");
    await pressInMenu("Enter");
    expectEqual(PREFERRED.join(","), "contrast off", "a press switches More contrast off");
    expectEqual(switchState("More contrast"), "false", "its Switch shows off");
    expectEqual(switchState("Precise selection"), "true", "the other is left alone");
    expectEqual(menuPanels().length, 2, "the menu stays open");
    // Under More contrast the off switch row keeps its knob and its track 3:1 apart, and the on
    // track 3:1 from the off track, in the theme the story is drawn in.
    const off = [...(menuPanels()[1]?.querySelectorAll("[role='menuitemcheckbox']") ?? [])].find((
      item,
    ) => (item.querySelector(".nui-menu__text")?.textContent ?? "").trim() === "More contrast")
      ?.querySelector(".nui-switch");
    expectTrue(off !== null && off !== undefined, "the More contrast row draws its switch");
    if (off !== null && off !== undefined) {
      // The track fades to its off color over `duration-fast`: it is read once it has settled.
      await waitUntil(
        () => getComputedStyle(off).backgroundColor === resolved("border-more"),
        "the off track settles to border-more",
      );
      await holdsSwitchContrast(off, "Main menu, More contrast");
    }
  },
};

/**
 * A story of a vault dialog whose play checks it shows each of `texts`, the primary last.
 */
function dialogStory(
  part: Part,
  name: string,
  texts: readonly string[],
  primary: string,
): Story<PartArgs> {
  return {
    name,
    args: { part },
    play: async (context: PlayContext<PartArgs>) => {
      // Dialogs draw in a layer outside the story's element, so the whole page is read.
      const page = context.canvasElement.ownerDocument;
      await waitUntil(() => page.querySelector("[role='dialog']") !== null, "the dialog open");
      const words = page.body.textContent ?? "";
      for (const text of texts) expectTrue(words.includes(text), `${name} shows "${text}"`);
      const buttons = [...page.querySelectorAll<HTMLButtonElement>(".nui-dialog__actions button")];
      expectEqual(buttons.at(-1)?.textContent?.trim(), primary, "the primary is the last button");
    },
  };
}

export const NewVaultDialog = dialogStory(
  "new-vault",
  "File, New vault's dialog",
  ["Create a vault", "Name", "Location"],
  "Create vault",
);

export const OpenVaultDialog = dialogStory(
  "open-vault",
  "File, Open vault's dialog",
  ["Open a folder as a vault", "Folder"],
  "Open vault",
);
