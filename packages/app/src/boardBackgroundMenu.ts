/**
 * @module
 * The board menu's Board, Background color submenu (#222, ADR-0254): Default (the theme's own
 * ground) and the eleven named backgrounds, each a radio row with a swatch of its color in the
 * theme on screen. A row runs `board.background.set` with its name, or with null for Default, so a
 * choice is the registered command an agent calls as `board_background_set`, undoable and shown to
 * everyone on the board.
 */
import { createElement } from "react";
import type { NuiMenuItem } from "@notorious/ui/kit";
import type { BoardBackgroundName } from "@notorious/protocol";
import {
  BOARD_BACKGROUND_KEYS,
  type BoardBackgroundKey,
  boardGround,
  color,
  type ThemeName,
} from "@notorious/ui";
import { pageTheme } from "./screenTheme.ts";
import { translate } from "./language.ts";
import type { MessageId } from "./messages/english.ts";
import type { PageCall } from "./toolSlots.ts";

/**
 * The words for each background in the menu, from the catalog.
 */
const BACKGROUND_MESSAGES: Readonly<Record<BoardBackgroundKey, MessageId>> = {
  white: "boardMenu.background.white",
  light_gray: "boardMenu.background.lightGray",
  gray: "boardMenu.background.gray",
  dark_gray: "boardMenu.background.darkGray",
  black: "boardMenu.background.black",
  light_yellow: "boardMenu.background.lightYellow",
  light_orange: "boardMenu.background.lightOrange",
  light_pink: "boardMenu.background.lightPink",
  light_violet: "boardMenu.background.lightViolet",
  light_blue: "boardMenu.background.lightBlue",
  light_green: "boardMenu.background.lightGreen",
};

/**
 * The value of the Default row.
 */
export const DEFAULT_BACKGROUND_VALUE = "board.background.default";

/**
 * The value a background's row reports.
 */
export function backgroundValue(name: BoardBackgroundName): string {
  return `board.background.${name}`;
}

/**
 * Every background row's value and the command it runs, for the menu's row table: Default clears
 * the background, each name sets it.
 */
export function backgroundCalls(): ReadonlyMap<string, PageCall> {
  const calls = new Map<string, PageCall>([
    [DEFAULT_BACKGROUND_VALUE, { command: "board.background.set", input: { name: null } }],
  ]);
  for (const name of BOARD_BACKGROUND_KEYS) {
    calls.set(backgroundValue(name), { command: "board.background.set", input: { name } });
  }
  return calls;
}

/**
 * A swatch and its words, drawn in the row in place of the plain label: a rounded square of the
 * color with a hairline edge, so a white ground shows on a white menu and a black one on a dark.
 */
function swatchRow(ground: string, label: string) {
  const square = createElement("span", {
    "aria-hidden": true,
    style: {
      display: "inline-block",
      width: 16,
      height: 16,
      flex: "none",
      borderRadius: 4,
      background: ground,
      boxShadow: "inset 0 0 0 1px color-mix(in srgb, var(--foreground) 28%, transparent)",
    },
  });
  return createElement(
    "span",
    { style: { display: "inline-flex", alignItems: "center", gap: 8 } },
    square,
    label,
  );
}

/**
 * The submenu's rows: Default, then the eleven backgrounds, the board's current one checked. A
 * name that is none of the eleven checks Default, which is how the board draws it.
 */
export function backgroundRows(
  current: unknown,
  theme: ThemeName = pageTheme(),
): NuiMenuItem[] {
  const shown = boardGround(current, theme) === undefined ? null : current;
  const row = (
    value: string,
    label: string,
    ground: string,
    checked: boolean,
  ): NuiMenuItem => ({
    label,
    value,
    type: "radio",
    checked,
    // The chosen row is the submenu's Tab stop, so the keyboard reaches a list that scrolls.
    ...(checked ? { active: true } : {}),
    content: swatchRow(ground, label),
  });
  return [
    row(
      DEFAULT_BACKGROUND_VALUE,
      translate("boardMenu.background.default"),
      color("canvas", theme),
      shown === null,
    ),
    ...BOARD_BACKGROUND_KEYS.map((name) =>
      row(
        backgroundValue(name),
        translate(BACKGROUND_MESSAGES[name]),
        boardGround(name, theme)?.ground ?? color("canvas", theme),
        shown === name,
      )
    ),
  ];
}
