/**
 * @module
 * The surface behind a dialog covers the window below the title bar, whichever screen opened the
 * dialog (#4176, ADR-0690), in both themes: Rename on the vault home and a press on the sidebar
 * under it, Export on a board, Forget vault in Settings after its page changed, a sheet and the
 * command palette. The bar's end is measured, so a maximized window's shorter bar and a bar that
 * grows while a dialog is open are each followed, and with no bar the whole window is covered. The
 * window buttons in the bar still answer. The scenarios are in e2e/scenarios/dialogs/scrimBox.feature.
 */
import { Nui } from "@notorious/ui/kit";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { expectEqual, expectSameList, expectTrue } from "../../../storybook/harness/assertions.ts";
import { menuRow, pressWithMouse } from "../../../storybook/harness/chromePlays.ts";
import { waitUntil } from "../../../storybook/harness/editSteps.ts";
import {
  coveringSurface,
  drawnBarEnd,
  expectCoversWindow,
  openedSurface,
  pressBehind,
} from "../../../storybook/harness/scrimBoxPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { barControl, titleBarReady } from "../../../storybook/harness/titleBarPlays.ts";
import { NO_AGENT_KEYS } from "../src/agentKeyActions.ts";
import { PaletteDialog } from "../src/commandPaletteView.tsx";
import { ExportDialog } from "../src/exportDialog.tsx";
import { translate as say, useTranslate } from "../src/language.ts";
import { NavigationDock } from "../src/navigationDock.tsx";
import { useNavStore } from "../src/navStore.ts";
import { appPaletteSource } from "../src/paletteSources.ts";
import { SettingsScreen, type SettingsSection } from "../src/settingsScreen.tsx";
import { useAppStore } from "../src/store/appStore.ts";
import { AppTitleBar } from "../src/titleBar.tsx";
import type { AppSnapshot } from "../src/types.ts";
import { VaultHome } from "../src/vaultHome/vaultHome.tsx";

/**
 * What a story draws.
 */
interface ScrimArgs {
  /**
   * What fills the window under the bar.
   */
  readonly screen: "home" | "board" | "settings" | "sheet" | "palette";
  /**
   * Whether the title bar is drawn: while a board is presented it is not.
   */
  readonly bar: boolean;
  /**
   * Whether the window is maximized, so its bar gives up the frame Windows keeps above the page.
   */
  readonly maximized: boolean;
}

const NOTHING = () => {};

const APP: AppSnapshot = {
  vault: { id: "01JB8Q00000000000000000VLT", name: "My vault", path: "C:\\Vaults\\v" },
  entries: [
    {
      id: "1@1",
      kind: "project",
      name: "Japan trip 2027",
      parent: null,
      index: 0,
      documentId: null,
    },
    {
      id: "2@1",
      kind: "board",
      name: "Trip budget",
      parent: "1@1",
      index: 0,
      documentId: "01JB8Q0000000000000000BDG",
    },
  ],
  recent: [],
  defaultLocation: "C:\\Vaults",
  person: "Sam",
  removed: [],
  preferences: { launch: "last", theme: "system", language: "auto" },
  agentEndpoint: null,
  version: "0.35.0",
};

/**
 * The device pixels of frame the shell reports above the page of a maximized window
 * (`win32Frame.test.ts`).
 */
const MAXIMIZED_FRAME_TOP = 7;

/**
 * How tall the row that makes the bar grow is, in pixels.
 */
const GROWN_ROW_HEIGHT = 20;

/**
 * What the bar asked the shell for, in order.
 */
const ASKED: string[] = [];

/**
 * The shell's binding for the window, answering that the page draws the frame, so the bar draws the
 * caption buttons, and noting what it was asked.
 */
function installWindowBinding(maximized: boolean): void {
  ASKED.length = 0;
  const answer = {
    chrome: "custom",
    maximized,
    active: true,
    frameTop: maximized ? MAXIMIZED_FRAME_TOP : 0,
  };
  Reflect.set(globalThis, "bindings", {
    notoriousWindow: (action: unknown) => {
      ASKED.push(typeof action === "string" ? action : JSON.stringify(action));
      return Promise.resolve(answer);
    },
  });
}

/**
 * The vault home, whose Rename and Export dialogs it draws inside itself.
 */
function Home(): ReactNode {
  return (
    <VaultHome
      app={APP}
      actions={{
        createProject: () => Promise.resolve(null),
        createBoard: () => Promise.resolve(),
        rename: () => Promise.resolve(),
        remove: () => Promise.resolve(null),
        restore: () => Promise.resolve(),
        openBoard: NOTHING,
        closeVault: NOTHING,
        exportScope: () => Promise.resolve({ written: [], folder: "C:\\Exports" }),
      }}
    />
  );
}

/**
 * A board's card with Export open, drawn inside the canvas, where a board's own dialogs are.
 */
function Board(): ReactNode {
  return (
    <div className="nui-workspace" data-surface="board">
      <main className="nui-lifted" style={{ flex: 1 }}>
        <div className="nui-canvas relative">
          <ExportDialog
            name="Trip budget"
            folder="C:\\Exports"
            onExport={() => Promise.resolve({ written: [], folder: "C:\\Exports" })}
            onDone={NOTHING}
            onClose={NOTHING}
          />
        </div>
      </main>
    </div>
  );
}

/**
 * Settings, on the page its sidebar was last pressed for.
 */
function Settings(): ReactNode {
  const [section, setSection] = useState<SettingsSection>("general");
  return (
    <SettingsScreen
      key={section}
      section={section}
      app={APP}
      actions={{
        setPreference: NOTHING,
        setPlugin: NOTHING,
        agentKeys: NO_AGENT_KEYS,
        forgetVault: NOTHING,
        setRetention: () => Promise.resolve(),
        choose: setSection,
        back: NOTHING,
      }}
    />
  );
}

/**
 * The command palette over an empty screen.
 */
function Palette(): ReactNode {
  const translate = useTranslate();
  const source = useMemo(() => appPaletteSource(true, NOTHING, "windows"), [translate]);
  return <PaletteDialog source={source} />;
}

/**
 * What a story puts under the bar.
 */
function Screen(props: Pick<ScrimArgs, "screen">): ReactNode {
  switch (props.screen) {
    case "home":
      return <Home />;
    case "board":
      return <Board />;
    case "settings":
      return <Settings />;
    case "sheet":
      return (
        <div className="nui-workspace relative">
          <Nui.Sheet open title="Trip budget details" onClose={NOTHING}>
            <p className="text-body">12 blocks, last changed today.</p>
          </Nui.Sheet>
        </div>
      );
    case "palette":
      return (
        <div className="nui-workspace relative">
          <Palette />
        </div>
      );
  }
}

/**
 * The window as the app lays it out: the bar, then the dock with the panel kept open beside the
 * screen. The stores and the shell's answer are taken away with the story.
 */
function ScrimWindow(args: ScrimArgs): ReactNode {
  const app = useAppStore((state) => state.app);
  useMemo(() => installWindowBinding(args.maximized), [args.maximized]);
  useLayoutEffect(() => {
    useAppStore.getState().setApp(APP);
    useNavStore.setState({ recent: [], intent: null, docked: true });
    return () => {
      useAppStore.getState().setApp(null);
      useNavStore.setState({ docked: false });
    };
  }, []);
  useEffect(() => () => void Reflect.deleteProperty(globalThis, "bindings"), []);
  return (
    <div
      className="nui-app nui-root"
      style={{ height: "100vh", display: "flex", flexDirection: "column" }}
    >
      {args.bar
        ? (
          <AppTitleBar
            vault
            navigationOpen={args.screen !== "settings"}
            actions={{ toggleNavigation: NOTHING, search: NOTHING }}
            items={null}
          />
        )
        : null}
      {app === null ? null : (
        <NavigationDock
          enabled
          settingsShown={args.screen === "settings"}
          onMainMenu={NOTHING}
          onBoardMenu={NOTHING}
        >
          <Screen screen={args.screen} />
        </NavigationDock>
      )}
    </div>
  );
}

const meta: StoryMeta<ScrimArgs> = {
  title: "App/Dialogs/What a dialog dims",
  render: (args) => <ScrimWindow key={JSON.stringify(args)} {...args} />,
  args: { screen: "home", bar: true, maximized: false },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The project's row in the sidebar, once it is drawn.
 */
async function projectRow(): Promise<HTMLElement> {
  const find = () => document.querySelector<HTMLElement>("#navigation-panel [data-entry='1@1']");
  await waitUntil(() => find() !== null, "the project's row in the sidebar");
  const row = find();
  if (row === null) throw new Error("no project row");
  return row;
}

/**
 * Opens Rename for the project from its row in the sidebar, as a right press does.
 */
async function openRename(): Promise<void> {
  const row = await projectRow();
  row.dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 160, clientY: 160 }),
  );
  await waitUntil(
    () => document.querySelector("[role='menuitem']") !== null,
    "the project's menu",
  );
  await pressWithMouse(menuRow("Rename"));
  await openedSurface("the Rename dialog");
  await waitUntil(
    () => document.querySelector("[role='menuitem']") === null,
    "the project's menu to have left",
  );
}

/**
 * Rename on the vault home covers the sidebar, and a press on a sidebar row under it is the
 * surface's: it closes this dialog, as a press beside it does, and nothing behind it changes.
 */
export const HomeRename: Story<ScrimArgs> = {
  name: "Rename on the vault home covers the sidebar",
  play: async () => {
    await openRename();
    expectCoversWindow("Rename on the vault home");
    const before = useNavStore.getState();
    await pressBehind(await projectRow(), "the project's row");
    const after = useNavStore.getState();
    expectEqual(after.docked, before.docked, "whether the sidebar is open");
    expectEqual(after.intent, null, "what the sidebar asked of Home");
    expectEqual(document.querySelector("[role='menuitem']"), null, "no menu opened behind");
    expectTrue(document.querySelector("#navigation-panel") !== null, "the sidebar still drawn");
  },
};

/**
 * Export on a board has the same box, though the canvas it is drawn in is smaller.
 */
export const BoardExport: Story<ScrimArgs> = {
  name: "Export on a board covers the window",
  args: { screen: "board" },
  play: async () => {
    await titleBarReady();
    await openedSurface("the Export dialog");
    expectCoversWindow("Export on a board");
  },
};

/**
 * A button on the page by its words, once they have arrived.
 */
async function buttonNamed(words: string): Promise<HTMLElement> {
  const find = () =>
    [...document.querySelectorAll<HTMLElement>("button")].find((each) =>
      each.textContent?.trim() === words
    );
  await waitUntil(() => find() !== undefined, `the ${words} button`);
  const button = find();
  if (button === undefined) throw new Error(`no ${words} button`);
  return button;
}

/**
 * Forget vault in Settings, opened just after its page changed, covers the window too: the change
 * of page leaves nothing that would box the dialog (#3879 had its own rule here).
 */
export const SettingsDialog: Story<ScrimArgs> = {
  name: "A dialog in Settings covers the window",
  args: { screen: "settings" },
  play: async () => {
    await pressWithMouse(await buttonNamed(say("settings.section.vault")));
    await pressWithMouse(await buttonNamed(say("settings.vault.forget")));
    await openedSurface("the Forget vault dialog");
    await waitUntil(
      () => document.querySelector("[data-swap]")?.getAnimations().length !== 1,
      "the page to have arrived",
    );
    expectCoversWindow("Forget vault in Settings");
  },
};

/**
 * On a maximized window the bar is drawn shorter, and the surface starts where it ends.
 */
export const MaximizedBar: Story<ScrimArgs> = {
  name: "On a maximized window it starts where the shorter bar ends",
  args: { maximized: true },
  play: async () => {
    await titleBarReady();
    await waitUntil(
      () => document.querySelector("[data-action='restore']") !== null,
      "the bar of a maximized window",
    );
    await openRename();
    expectCoversWindow("Rename on a maximized window");
  },
};

/**
 * A bar whose content grows while a dialog is open is followed, and followed back.
 */
export const BarGrows: Story<ScrimArgs> = {
  name: "It follows a bar that grows while a dialog is open",
  play: async () => {
    await openRename();
    const rest = drawnBarEnd();
    const row = document.createElement("div");
    row.style.height = `${GROWN_ROW_HEIGHT}px`;
    document.querySelector("[data-titlebar]")?.append(row);
    expectEqual(drawnBarEnd(), rest + GROWN_ROW_HEIGHT, "the end of the bar with a row more");
    await waitUntil(
      () => coveringSurface()?.getBoundingClientRect().top === drawnBarEnd(),
      "the surface to follow the bar down",
    );
    expectCoversWindow("Rename under a taller bar");
    row.remove();
    expectEqual(drawnBarEnd(), rest, "the end of the bar as it was");
    await waitUntil(
      () => coveringSurface()?.getBoundingClientRect().top === rest,
      "the surface to follow the bar up",
    );
    expectCoversWindow("Rename under the bar as it was");
  },
};

/**
 * With no title bar, as while a board is presented, the whole window is covered.
 */
export const NoTitleBar: Story<ScrimArgs> = {
  name: "With no title bar it covers the whole window",
  args: { bar: false },
  play: async () => {
    await openRename();
    expectEqual(drawnBarEnd(), 0, "the end of a bar that is not drawn");
    expectCoversWindow("Rename with no title bar");
  },
};

/**
 * A sheet has a dialog's box.
 */
export const SheetBox: Story<ScrimArgs> = {
  name: "A sheet covers the window",
  args: { screen: "sheet" },
  play: async () => {
    await titleBarReady();
    await openedSurface("the sheet");
    expectCoversWindow("a sheet");
  },
};

/**
 * The command palette has a dialog's box, and its card stays where it was: `--overlay-top` below
 * the window's top edge.
 */
export const PaletteBox: Story<ScrimArgs> = {
  name: "The command palette covers the window",
  args: { screen: "palette" },
  play: async () => {
    await titleBarReady();
    const surface = await openedSurface("the command palette");
    expectCoversWindow("the command palette");
    const top = Number.parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue("--overlay-top"),
    );
    const card = surface.querySelector<HTMLElement>(".nui-overlay-card");
    expectEqual(card?.offsetTop, top - drawnBarEnd(), "the palette's card below the bar");
  },
};

/**
 * With a dialog open each window button is what a press at its middle lands on, and each reaches
 * the shell with the dialog still open.
 */
export const TitleBarLive: Story<ScrimArgs> = {
  name: "The window buttons work while a dialog is open",
  play: async () => {
    await titleBarReady();
    await openRename();
    ASKED.length = 0;
    for (const action of ["minimize", "maximize", "close"]) {
      const button = barControl(`.nui-caption-buttons__button[data-action='${action}']`, action);
      const box = button.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      expectTrue(hit !== null && button.contains(hit), `a press to land on ${action}`);
      await pressWithMouse(button);
    }
    expectSameList(ASKED, ["minimize", "toggleMaximize", "close"], "what the shell was asked");
    expectTrue(coveringSurface() !== undefined, "the dialog still open");
  },
};
