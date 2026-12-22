/**
 * @module
 * Settings beside the navigation panel's place (ADR-0574): the dock with the panel kept open and
 * Settings shown draws one sidebar, Settings' own sections, where the panel was, and the page's card
 * starts at the same edge as it does beside the open panel (measured in a second story with a board's
 * card and the panel, from the kit's tokens), so nothing moves between them. Each runs in light and
 * dark like every story (storybook/scripts/interactionTests.ts), counts the sidebars on screen and
 * checks the keyboard lands in Settings' sidebar.
 */
import { useMainMenuStandIn } from "../../../storybook/harness/mainMenuStandIn.tsx";
import { NO_AGENT_KEYS } from "../src/agentKeyActions.ts";
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { PANEL_STORY_FRAME_HEIGHT } from "../../../storybook/harness/panelStoryFrame.ts";
import { waitUntil } from "../../../storybook/harness/editSteps.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { useLayoutEffect } from "react";
import { NavigationDock } from "../src/navigationDock.tsx";
import { NavigationPanel } from "../src/navigationPanel.tsx";
import { SettingsScreen } from "../src/settingsScreen.tsx";
import { useNavStore } from "../src/navStore.ts";
import { useAppStore } from "../src/store/appStore.ts";
import type { AppSnapshot } from "../src/types.ts";

const APP: AppSnapshot = {
  vault: { id: "01JB8Q00000000000000000VLT", name: "My vault", path: "C:\\Vaults\\v" },
  entries: [],
  recent: [],
  defaultLocation: "C:\\Vaults",
  person: "Sam",
  preferences: { launch: "last", theme: "system", language: "auto" },
  agentEndpoint: null,
  version: "0.35.0",
};

/**
 * What a story is given: which screen sits beside the panel's place.
 */
interface SettingsDockArgs {
  readonly screen: "settings" | "board";
}

const NOTHING = () => {};

/**
 * Settings in the dock, the panel kept open.
 */
function SettingsInDock() {
  useNavStore.setState({ docked: true });
  return (
    <NavigationDock enabled settingsShown onMainMenu={NOTHING} onBoardMenu={NOTHING}>
      <SettingsScreen
        section="general"
        app={APP}
        actions={{
          setPreference: NOTHING,
          setPlugin: NOTHING,
          agentKeys: NO_AGENT_KEYS,
          forgetVault: NOTHING,
          setRetention: () => Promise.resolve(),
          choose: NOTHING,
          back: NOTHING,
        }}
      />
    </NavigationDock>
  );
}

/**
 * The open panel beside a board's card, laid out as the dock lays it out in a wide window.
 */
function PanelBesideBoard() {
  const mainMenu = useMainMenuStandIn();
  const app = useAppStore((state) => state.app);
  useLayoutEffect(() => {
    useAppStore.getState().setApp(APP);
    useNavStore.setState({ recent: [], intent: null });
  }, []);
  return (
    <div className="nui-dock" data-mode="docked" data-flow style={{ height: "100%" }}>
      {mainMenu.menu}
      <div className="nui-dock__slot" data-flow>
        {app === null ? null : (
          <NavigationPanel
            mode="docked"
            onClose={NOTHING}
            onMainMenu={mainMenu.open}
            onBoardMenu={NOTHING}
          />
        )}
      </div>
      <div className="nui-dock__content">
        <div className="nui-workspace" data-surface="board">
          <div className="nui-lifted" style={{ flex: 1 }} />
        </div>
      </div>
    </div>
  );
}

const meta: StoryMeta<SettingsDockArgs> = {
  title: "App/Navigation panel/With Settings",
  render: (args) => (
    <div
      className="nui-app nui-root"
      style={{
        height: PANEL_STORY_FRAME_HEIGHT,
        position: "relative",
        display: "flex",
        flexDirection: "column",
      }}
    >
      {args.screen === "settings" ? <SettingsInDock /> : <PanelBesideBoard />}
    </div>
  ),
  args: { screen: "settings" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A kit length token in pixels, read where the page resolves it.
 */
function tokenPixels(name: string): number {
  const probe = document.createElement("div");
  probe.style.width = `var(${name})`;
  document.body.append(probe);
  const pixels = probe.getBoundingClientRect().width;
  probe.remove();
  return pixels;
}

/**
 * The distance from the dock's start edge to the card's start edge.
 */
function cardStart(): number {
  const dock = document.querySelector(".nui-dock")?.getBoundingClientRect();
  const card = document.querySelector(".nui-workspace > .nui-lifted")?.getBoundingClientRect();
  expectTrue(dock !== undefined && card !== undefined, "the dock and the card are drawn");
  if (dock === undefined || card === undefined) return Number.NaN;
  return card.left - dock.left;
}

/**
 * Where a board's card starts beside the open panel: the panel, its inset and the workspace's gutter.
 */
function cardStartBesidePanel(): number {
  return tokenPixels("--navigation-panel-width") + tokenPixels("--chrome-inset") +
    tokenPixels("--space-2");
}

/**
 * Waits for Settings' sidebar and checks it is the only one, holds the keyboard and sits as the panel does.
 */
async function expectOneSidebar(): Promise<void> {
  await waitUntil(() => document.getElementById("settings-sidebar") !== null, "Settings' sidebar");
  // The keyboard lands in the sidebar, where the panel it replaced had it.
  await waitUntil(
    () => document.getElementById("settings-sidebar")?.contains(document.activeElement) === true,
    "focus inside Settings' sidebar",
  );
  expectEqual(document.getElementById("navigation-panel"), null, "no navigation panel beside it");
  expectEqual(document.querySelectorAll("nav.nui-sidebar").length, 1, "one sidebar on screen");
  // The card starts where it starts beside the open panel, and the sidebar's rows are as wide as the panel.
  expectEqual(cardStart(), cardStartBesidePanel(), "the card starts at the panel's edge");
  const rows = document.querySelector("#settings-sidebar .nui-sidebar__full")
    ?.getBoundingClientRect();
  expectEqual(
    rows?.width,
    tokenPixels("--navigation-panel-width"),
    "the sidebar is as wide as the panel",
  );
}

/**
 * The distance from the dock's top edge to the middle of a first row (Settings' Back, or the panel's
 * vault row).
 */
function firstRowMiddle(row: Element | null): number {
  const dock = document.querySelector(".nui-dock")?.getBoundingClientRect();
  const box = row?.getBoundingClientRect();
  expectTrue(dock !== undefined && box !== undefined, "the dock and the first row are drawn");
  if (dock === undefined || box === undefined) return Number.NaN;
  return box.top + box.height / 2 - dock.top;
}

/**
 * Where the first row's middle is beside the open panel: the head's padding and half a row.
 */
function firstRowMiddleBesidePanel(): number {
  return tokenPixels("--space-2") + tokenPixels("--control-lg") / 2;
}

/**
 * Settings with the panel kept open: one sidebar.
 */
export const OneSidebar: Story<SettingsDockArgs> = {
  name: "Settings with the panel kept open: one sidebar",
  play: async () => {
    await expectOneSidebar();
    // Back sits where the panel's vault row sat (#3312): one baseline, so nothing shifts as Settings opens.
    expectEqual(
      firstRowMiddle(document.querySelector("#settings-sidebar .nui-sidebar__header .nui-button")),
      firstRowMiddleBesidePanel(),
      "Back is on the vault row's baseline",
    );
  },
};

/**
 * The reference: a board's card beside the open panel starts at the edge Settings' card starts at.
 */
export const BoardBesidePanel: Story<SettingsDockArgs> = {
  name: "A board's card beside the open panel: where Settings' card starts",
  args: { screen: "board" },
  play: async () => {
    await waitUntil(() => document.getElementById("navigation-panel") !== null, "the panel");
    expectEqual(cardStart(), cardStartBesidePanel(), "the board's card starts at the panel's edge");
    expectEqual(
      firstRowMiddle(document.getElementById("navigation-vault")),
      firstRowMiddleBesidePanel(),
      "the vault row's middle is the head's padding and half a row down",
    );
    expectEqual(
      document.getElementById("navigation-panel")?.getBoundingClientRect().width,
      tokenPixels("--navigation-panel-width"),
      "the panel is its token wide",
    );
  },
};
