/**
 * @module
 * The vault launcher and the first-run Welcome measured against the density spec's roles
 * (#1179, `docs/product/ui/density.md` section 5), in a 1280 by 800 window and in the narrowest
 * window Notorious allows, 500 by 360 (`docs/product/ui/titlebar.md` section 3.3). The page pads
 * `page-padding` (40), the launcher's two regions sit `region-gap` (40) apart, a heading is
 * `space-4` (16) above its content, a button `space-1-5` (6) above its description, and the
 * first run's buttons `space-2` (8) apart. In the narrow window Add a vault drops under the list
 * and the page scrolls rather than cutting anything. Each story runs in light and dark like every
 * story, with the accessibility check. Story files import only the harness (ADR-0020).
 */
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectDefined, expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { ExplorerContext } from "../src/explorer.tsx";
import type { AppSnapshot } from "../src/types.ts";
import { Welcome } from "../src/welcome.tsx";

const idle = () => Promise.resolve();
const ACTIONS = { createVault: idle, openVault: idle, forgetVault: idle, refresh: idle };

/**
 * The screen a story draws and the window it is drawn in.
 */
interface WelcomeArgs {
  readonly screen: "first-run" | "launcher";
  readonly width: number;
  readonly height: number;
}

const APP: AppSnapshot = {
  vault: null,
  entries: [],
  recent: [],
  defaultLocation: "C:\\Vaults",
  person: "Sam",
  preferences: { launch: "last", theme: "system" },
};

const RECENT = [
  { id: "a", name: "My vault", path: "C:\\Vaults\\My vault", lastOpened: "2026-10-06T10:00:00Z" },
  { id: "b", name: "Archive 2025", path: "D:\\Archive 2025", lastOpened: "2026-09-01T10:00:00Z" },
  { id: "c", name: "Client work", path: "D:\\Client work", lastOpened: "2026-08-01T10:00:00Z" },
];

function WelcomeStory(args: WelcomeArgs) {
  const app = args.screen === "launcher" ? { ...APP, recent: RECENT } : APP;
  return (
    <ExplorerContext.Provider value={null}>
      <div
        className="nui-app nui-root"
        data-welcome-window=""
        style={{ width: args.width, height: args.height }}
      >
        <Welcome app={app} actions={ACTIONS} />
      </div>
    </ExplorerContext.Provider>
  );
}

const meta: StoryMeta<WelcomeArgs> = {
  title: "App/Screens/Welcome spacing",
  render: (args) => <WelcomeStory {...args} />,
  args: { screen: "launcher", width: 1280, height: 800 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The screen's main panel, the lifted page.
 */
function page(context: PlayContext<WelcomeArgs>): HTMLElement {
  return expectDefined(
    context.canvasElement.querySelector<HTMLElement>("main.nui-lifted") ?? undefined,
    "the lifted page",
  );
}

/**
 * The page pads page-padding on every side and never scrolls sideways.
 */
function checkPage(main: HTMLElement): void {
  const style = getComputedStyle(main);
  for (
    const side of [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft]
  ) {
    expectEqual(side, "40px", "the page pads page-padding");
  }
  expectEqual(style.overflowY, "auto", "a short window scrolls the page");
  expectTrue(main.scrollWidth <= main.clientWidth, "nothing runs past the page's side");
}

/**
 * The launcher's regions, headings and descriptions take the spec's steps.
 */
function checkLauncher(main: HTMLElement, narrow: boolean): void {
  const sections = [...main.querySelectorAll<HTMLElement>("section")];
  expectEqual(sections.length, 2, "Recent vaults and Add a vault");
  const list = expectDefined(sections[0], "the Recent vaults region");
  const add = expectDefined(sections[1], "the Add a vault region");
  const row = expectDefined(list.parentElement ?? undefined, "the regions' row");
  expectEqual(getComputedStyle(row).columnGap, "40px", "the regions are region-gap apart");
  expectTrue(row.getBoundingClientRect().width <= 800, "the regions keep to 800 at most");
  for (const section of sections) {
    expectEqual(getComputedStyle(section).rowGap, "16px", "a heading is space-4 over its content");
  }
  for (const pair of add.querySelectorAll<HTMLElement>("p")) {
    const holder = expectDefined(pair.parentElement ?? undefined, "a button and its line");
    expectEqual(getComputedStyle(holder).rowGap, "6px", "a button is space-1-5 over its line");
  }
  const listBox = list.getBoundingClientRect();
  const addBox = add.getBoundingClientRect();
  if (narrow) {
    expectTrue(addBox.top >= listBox.bottom, "in a narrow window Add a vault drops under the list");
    expectTrue(addBox.right <= main.getBoundingClientRect().right, "and stays inside the page");
  } else {
    expectEqual(addBox.top, listBox.top, "in a wide window Add a vault sits beside the list");
    expectEqual(Math.round(addBox.left - listBox.right), 40, "region-gap apart");
  }
}

/**
 * The first run's column sits in the page and its buttons are space-2 apart.
 */
function checkFirstRun(main: HTMLElement): void {
  const buttons = [...main.querySelectorAll<HTMLElement>("button")];
  expectEqual(buttons.length, 2, "Get started and Open an existing vault");
  const row = expectDefined(buttons[0]?.parentElement ?? undefined, "the buttons' row");
  expectEqual(getComputedStyle(row).columnGap, "8px", "buttons in a row are space-2 apart");
  const column = expectDefined(row.parentElement ?? undefined, "the column");
  expectTrue(column.getBoundingClientRect().width <= 520, "the column keeps to dialog-width-md");
  // A column taller than the page starts at the page's padding, so its top is never cut.
  expectTrue(
    column.getBoundingClientRect().top >= main.getBoundingClientRect().top + 40 - main.scrollTop,
    "the column's top is inside the page",
  );
}

/**
 * A story of `screen` in a window `width` by `height`, measured.
 */
function measured(
  screen: WelcomeArgs["screen"],
  name: string,
  width: number,
  height: number,
): Story<WelcomeArgs> {
  return {
    name,
    args: { screen, width, height },
    play: (context: PlayContext<WelcomeArgs>) => {
      const main = page(context);
      checkPage(main);
      if (screen === "launcher") checkLauncher(main, width < 760);
      else checkFirstRun(main);
      return Promise.resolve();
    },
  };
}

export const LauncherWide = measured("launcher", "Vault launcher, 1280 by 800", 1280, 800);
export const LauncherNarrowest = measured("launcher", "Vault launcher, 500 by 360", 500, 360);
export const FirstRunWide = measured("first-run", "Welcome, 1280 by 800", 1280, 800);
export const FirstRunNarrowest = measured("first-run", "Welcome, 500 by 360", 500, 360);
