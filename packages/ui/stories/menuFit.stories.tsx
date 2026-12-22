/**
 * @module
 * The kit's menus as the app fits them (`src/menuFitDom.ts`), in light and dark: a menu opened
 * at the window's corner or its right edge whose Add submenu holds twelve rows, past the 384
 * pixels the kit's menu shows whole, so it scrolls. Each play walks into the submenu by the keys,
 * to its end and back, and moves the pointer over it; the submenu stays inside the window and
 * keeps one row in the tab order, so the accessibility check, run on every story, finds keyboard
 * access to its scroll (#1433). Story files import only their own package and the harness
 * (ADR-0020).
 */
import type { ReactNode } from "react";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  scrollingSubmenuKeepsATabStop,
  TWELVE_ROWS,
} from "../../../storybook/harness/submenuScrollPlays.ts";
import { Nui } from "../kit.ts";
import { nothing } from "./kitPlay.ts";

/**
 * A story's arguments: the edge of the window the menu opens at.
 */
interface MenuFitArgs {
  readonly place: "corner" | "right";
  /**
   * The menu's rows: the board's own fifteen, or the four a short menu holds (#1452).
   */
  readonly rows?: "board" | "short";
}

/**
 * How near the edge the menu is opened, in pixels, as a right click a few pixels from it.
 */
const NEAR_EDGE = 6;

/**
 * The menu's rows, about as many as the empty board's menu has, with the twelve-row Add submenu
 * in its second group.
 */
const ROWS = [
  { value: "paste", label: "Paste here", icon: "clipboard-paste", kbd: "Ctrl V" },
  {
    value: "paste-in-place",
    label: "Paste in place",
    icon: "clipboard-paste",
    kbd: "Ctrl Shift V",
  },
  { value: "select-all", label: "Select all", icon: "square-dashed-mouse-pointer", kbd: "Ctrl A" },
  "-",
  {
    value: "add",
    label: "Add",
    icon: "plus",
    items: TWELVE_ROWS.map((label) => ({ value: `add.${label}`, label })),
  },
  { value: "comment", label: "Add comment", icon: "message-square", kbd: "C" },
  "-",
  { value: "fit", label: "Zoom to fit", icon: "maximize", kbd: "Shift 1" },
  { value: "zoom-100", label: "Zoom to 100%", kbd: "Shift 0" },
  "-",
  { value: "import", label: "Import", icon: "upload" },
  { value: "templates", label: "Templates", icon: "layout-dashboard" },
  { value: "export", label: "Export board", icon: "download", kbd: "Ctrl Shift E" },
  "-",
  { value: "shortcuts", label: "Keyboard shortcuts", icon: "keyboard", kbd: "F1" },
];

/**
 * A short menu of four rows whose Add submenu holds twelve, so the submenu is taller than the
 * menu it opens from. At the window's corner the kit's placement used to measure the menu as tall
 * as its submenu, lift the submenu by the room that left, and measure again, over and over until
 * React gave up (#1452).
 */
const SHORT_ROWS = [
  { value: "paste", label: "Paste here", icon: "clipboard-paste", kbd: "Ctrl V" },
  { value: "select-all", label: "Select all", icon: "square-dashed-mouse-pointer", kbd: "Ctrl A" },
  {
    value: "add",
    label: "Add",
    icon: "plus",
    items: TWELVE_ROWS.map((label) => ({ value: `add.${label}`, label })),
  },
  { value: "fit", label: "Zoom to fit", icon: "maximize", kbd: "Shift 1" },
];

/**
 * The menu opened near the window's `place`, in the app's root.
 */
function MenuAtTheEdge(props: MenuFitArgs): ReactNode {
  const view = document.documentElement;
  const at = {
    x: view.clientWidth - NEAR_EDGE,
    y: props.place === "corner" ? view.clientHeight - NEAR_EDGE : view.clientHeight / 2,
  };
  return (
    <div className="nui-app nui-root" style={{ minHeight: "100vh" }}>
      <h1 className="sr-only">A submenu that scrolls</h1>
      <Nui.Menu
        at={at}
        label="Board"
        items={props.rows === "short" ? SHORT_ROWS : ROWS}
        onSelect={nothing}
        onClose={nothing}
      />
    </div>
  );
}

/**
 * The stories' title and layout.
 */
const meta: StoryMeta<MenuFitArgs> = {
  title: "Kit/Menu fit",
  render: (args) => <MenuAtTheEdge {...args} />,
  args: { place: "corner" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Opened at the bottom right corner: the menu opens above and to the left, and its twelve-row
 * submenu on the side with room, lifted inside the window.
 */
export const TwelveRowSubmenuAtTheCorner: Story<MenuFitArgs> = {
  name: "Twelve-row submenu at the corner",
  args: { place: "corner" },
  play: () => scrollingSubmenuKeepsATabStop("Add", TWELVE_ROWS),
};

/**
 * Opened at the right edge: the twelve-row submenu opens on the left of the menu.
 */
export const TwelveRowSubmenuAtTheRightEdge: Story<MenuFitArgs> = {
  name: "Twelve-row submenu at the right edge",
  args: { place: "right" },
  play: () => scrollingSubmenuKeepsATabStop("Add", TWELVE_ROWS),
};

/**
 * Opened at the bottom right corner with four rows: the short menu sits above the corner by its
 * own height, and its twelve-row submenu is lifted inside the window, in place of the placement
 * looping (#1452).
 */
export const ShortMenuWithATwelveRowSubmenuAtTheCorner: Story<MenuFitArgs> = {
  name: "Short menu, twelve-row submenu at the corner",
  args: { place: "corner", rows: "short" },
  play: () => scrollingSubmenuKeepsATabStop("Add", TWELVE_ROWS),
};
