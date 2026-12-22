/// <reference lib="dom" />
/**
 * @module
 * The board in Windows high contrast and with more contrast (#230, ADR-0114), on the whole chrome
 * over the small board. The story asks the harness for the contrast, since a story cannot turn
 * the system's on; the pictures taken with forced colors emulated show the chrome too. The plays
 * select a note and read the overlay's pixels: under forced colors the selection line is the
 * system's Highlight, and with more contrast it is 2 pixels wide with the halo inside it; the
 * chrome's forced color rules are on the page.
 */
import { readSystemColor } from "@notorious/canvas";
import { expectDefined, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { type HarnessState } from "./harnessState.ts";
import { railReady } from "./railPlays.ts";
import {
  type Channels,
  channelsOf,
  overlayPixel,
  overlaySettled,
  sameColor,
  tokenChannels,
} from "./selectionPlays.ts";

/**
 * The note the plays select.
 */
const NOTE = "note-plan";

/**
 * Selects the note and answers the screen column of its left edge and a row a quarter down.
 */
async function selectNote(
  state: HarnessState,
): Promise<{ readonly x: number; readonly y: number }> {
  await state.run("board.selection.set", { ids: [NOTE] });
  await animationFrames(3);
  const bounds = expectDefined(
    state.blockBounds(NOTE),
    `${NOTE}'s bounds on screen`,
  );
  return {
    x: Math.round(bounds.x) + 0.5,
    y: Math.round(bounds.y + bounds.h / 4) + 0.5,
  };
}

/**
 * The overlay's color at a point, checked opaque.
 */
function opaqueAt(
  state: HarnessState,
  x: number,
  y: number,
  what: string,
): Channels {
  const [red, green, blue, alpha] = overlayPixel(state, { x, y });
  expectTrue(alpha > 240, `${what} to be opaque, not ${alpha}`);
  return [red, green, blue];
}

/**
 * Under forced colors the selection line is Highlight, and the chrome's rules are on the page.
 */
export async function forcedColorsSelection(): Promise<void> {
  const state = await settledHarness();
  await railReady();
  const edge = await selectNote(state);
  await overlaySettled(state);
  const highlight = channelsOf(
    expectDefined(readSystemColor("Highlight"), "Highlight"),
  );
  const line = opaqueAt(state, edge.x, edge.y, "the selection line");
  expectTrue(
    sameColor(line, highlight),
    `the line to be Highlight ${highlight}, not ${line}`,
  );
  const rules = [...document.querySelectorAll("style")].map((style) => style.textContent ?? "");
  expectTrue(
    rules.some((text) => text.includes("forced-colors: active") && text.includes(".nui-tool-rail")),
    "the chrome's forced color rules on the page",
  );
}

/**
 * The computed value of the root's custom property `--name`, trimmed.
 */
function rootToken(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
}

/**
 * The More contrast setting on (#2964): the root is marked, the borders, secondary text and focus
 * rings are their `-more` tokens in the page's own cascade, a control focused from the keyboard
 * wears the stronger ring, and the board's selection line is 2 pixels wide, as under the system's
 * own request. Where the keyboard is: on the rail's first button, which holds it to the end.
 */
export async function moreContrastSetting(): Promise<void> {
  await settledHarness();
  await railReady();
  // The mark and the cascade first, then the keyboard's ring on a real control, then the board.
  expectTrue(
    document.documentElement.hasAttribute("data-more-contrast"),
    "the root is marked while the setting is on",
  );
  for (
    const [token, more] of [
      ["border", "border-more"],
      ["input", "border-more"],
      ["border-strong", "border-strong-more"],
      ["muted-foreground", "muted-foreground-more"],
      ["ring", "ring-more"],
    ] as const
  ) {
    expectTrue(rootToken(token) === rootToken(more), `--${token} is --${more}`);
  }
  const button = expectDefined(
    document.querySelector<HTMLElement>("[data-region='tools'] button") ?? undefined,
    "the rail's first button",
  );
  button.focus({ focusVisible: true });
  await animationFrames(2);
  expectTrue(document.activeElement === button, "the keyboard is on the rail's first button");
  const ring = channelsOf(Number.parseInt(rootToken("ring-more").slice(1), 16));
  // The ring fades in, so it is read once it is whole: its color is the stronger ring's, opaque.
  await waitUntil(
    () => getComputedStyle(button).boxShadow.includes(`rgb(${ring.join(", ")})`),
    `the focused button wears the stronger ring: ${getComputedStyle(button).boxShadow}`,
  );
  await moreContrastSelection();
}

/**
 * With more contrast the selection line is 2 pixels wide, the halo inside it.
 */
export async function moreContrastSelection(): Promise<void> {
  const state = await settledHarness();
  await railReady();
  const edge = await selectNote(state);
  await overlaySettled(state);
  const blue = tokenChannels("--selection");
  for (const step of [0, 1]) {
    const line = opaqueAt(
      state,
      edge.x + step,
      edge.y,
      `the line's pixel ${step + 1}`,
    );
    expectTrue(
      sameColor(line, blue),
      `the line's pixel ${step + 1} to be --selection, not ${line}`,
    );
  }
  const halo = opaqueAt(state, edge.x + 2, edge.y, "the halo");
  expectTrue(
    sameColor(halo, tokenChannels("--canvas")),
    `the halo to be --canvas, not ${halo}`,
  );
}
