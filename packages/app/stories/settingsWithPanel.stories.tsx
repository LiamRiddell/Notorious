/**
 * @module
 * Settings beside the navigation panel's place (ADR-0574): the dock with the panel kept open and
 * Settings shown draws one sidebar, Settings' own sections, where the panel was, and the page's card
 * starts at the same edge as it does beside the open panel (measured in a second story with a board's
 * card and the panel, from the kit's tokens), so nothing moves between them. Each runs in light and
 * dark like every story (storybook/scripts/interactionTests.ts), counts the sidebars on screen and
 * checks the keyboard lands in Settings' sidebar. A third story opens a dialog over Settings and
 * measures that its scrim covers the whole settings card, top edge included (#3879), the scenario in
 * e2e/scenarios/settings/dialogsOverSettings.feature.
 */
import { useMainMenuStandIn } from "../../../storybook/harness/mainMenuStandIn.tsx";
import { NO_AGENT_KEYS } from "../src/agentKeyActions.ts";
import {
  expectEqual,
  expectNear,
  expectTrue,
  StoryCheckError,
} from "../../../storybook/harness/assertions.ts";
import { pressWithMouse } from "../../../storybook/harness/chromePlays.ts";
import { PANEL_STORY_FRAME_HEIGHT } from "../../../storybook/harness/panelStoryFrame.ts";
import { waitUntil } from "../../../storybook/harness/editSteps.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { useLayoutEffect } from "react";
import { NavigationDock } from "../src/navigationDock.tsx";
import { NavigationPanel } from "../src/navigationPanel.tsx";
import { SettingsScreen, type SettingsSection } from "../src/settingsScreen.tsx";
import { translate as say } from "../src/language.ts";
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
 * What a story is given: which screen sits beside the panel's place, and the section Settings is on.
 */
interface SettingsDockArgs {
  readonly screen: "settings" | "board";
  readonly section: SettingsSection;
}

const NOTHING = () => {};

/**
 * Settings in the dock, the panel kept open.
 */
function SettingsInDock(props: { readonly section: SettingsSection }) {
  useNavStore.setState({ docked: true });
  return (
    <NavigationDock enabled settingsShown onMainMenu={NOTHING} onBoardMenu={NOTHING}>
      <SettingsScreen
        section={props.section}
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
      {args.screen === "settings"
        ? <SettingsInDock section={args.section} />
        : <PanelBesideBoard />}
    </div>
  ),
  args: { screen: "settings", section: "general" },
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

/**
 * The Add agent button on the Agents page, once its words have arrived.
 */
function addAgentButton(): HTMLButtonElement | null {
  const label = say("agentKeys.add");
  for (const button of document.querySelectorAll<HTMLButtonElement>(".nui-page button")) {
    if (button.textContent?.trim() === label) return button;
  }
  return null;
}

/**
 * Presses Add agent with the mouse, at the button's middle, where a person would. Whatever is drawn
 * on top there has to be the button, or the press would not reach it.
 */
async function pressAddAgent(): Promise<void> {
  await waitUntil(() => addAgentButton() !== null, "the Add agent button");
  const button = addAgentButton();
  if (button === null) throw new StoryCheckError("no Add agent button");
  const box = button.getBoundingClientRect();
  const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  expectTrue(hit !== null && button.contains(hit), "the pointer lands on the Add agent button");
  await pressWithMouse(button);
}

/**
 * How opaque a computed color is, 0 to 255, in whatever form the browser wrote it: a canvas paints it
 * and its pixel is read.
 */
function alphaOf(color: string): number {
  const probe = document.createElement("canvas").getContext("2d");
  if (probe === null) throw new StoryCheckError("no 2D context to read a color with");
  probe.fillStyle = color;
  probe.fillRect(0, 0, 1, 1);
  return probe.getImageData(0, 0, 1, 1).data[3] ?? 0;
}

/**
 * A dialog over Settings dims the whole settings card (#3879): the dialog is drawn inside the card,
 * the scrim's box is the card's box and the layer that paints the dim fills that box and is seen, so
 * no strip at the card's top is left undimmed, and the card clips the scrim to its rounded corners.
 */
export const DialogDimsWholeCard: Story<SettingsDockArgs> = {
  name: "A dialog over Settings dims the whole settings card",
  args: { section: "agents" },
  play: async () => {
    await pressAddAgent();
    await waitUntil(
      () => document.querySelector(".nui-overlay [role='dialog']") !== null,
      "the Add agent dialog",
    );
    const dialog = document.querySelector(".nui-overlay [role='dialog']");
    const overlay = dialog?.closest(".nui-overlay") ?? null;
    const card = document.querySelector(".nui-workspace > .nui-lifted");
    expectTrue(
      dialog !== null && overlay !== null && card !== null,
      "the dialog, its overlay and the card are drawn",
    );
    const scrim = overlay.getBoundingClientRect();
    const whole = card.getBoundingClientRect();
    const open = dialog.getBoundingClientRect();
    expectTrue(open.width > 0 && open.height > 0, "the dialog has a box");
    expectTrue(
      open.top >= whole.top && open.left >= whole.left && open.right <= whole.right &&
        open.bottom <= whole.bottom,
      "the dialog is inside the card",
    );
    expectTrue(
      dialog.checkVisibility({ visibilityProperty: true, contentVisibilityAuto: true }),
      "the dialog is not hidden",
    );
    for (const edge of ["top", "left", "right", "bottom"] as const) {
      expectNear(scrim[edge], whole[edge], 0.5, `the scrim's ${edge} edge on the card's`);
    }
    // The scrim fades in; what it dims with is read once that has ended.
    await Promise.all(overlay.getAnimations({ subtree: true }).map((motion) => motion.finished));
    const dim = getComputedStyle(overlay, "::before");
    for (const edge of ["top", "left", "right", "bottom"] as const) {
      expectNear(
        Number.parseFloat(dim[edge]),
        0,
        0.5,
        `the dim layer's ${edge} inset in the scrim`,
      );
    }
    expectTrue(
      alphaOf(dim.backgroundColor) > 0,
      `the scrim to dim, got ${dim.backgroundColor}`,
    );
    expectTrue(Number(dim.opacity) > 0, `the dim layer is seen, got opacity ${dim.opacity}`);
    expectEqual(dim.backdropFilter, "none", "the dialog scrim has no blur");
    const clip = getComputedStyle(card);
    expectEqual(clip.overflow, "hidden", "the card clips the scrim");
    expectTrue(
      Number.parseFloat(clip.borderTopLeftRadius) > 0,
      `the card's top corners are rounded, got ${clip.borderTopLeftRadius}`,
    );
  },
};
