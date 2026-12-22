/// <reference lib="dom" />
/**
 * @module
 * The check of the docked chat's shell (the owner's feedback of 5 December 2026, pitfall P32): the
 * docked column is one of the family of docked panels, so beside an open Layers panel it has the
 * panel's own radius token, material, shadow, inset from the window's end and top, and a foot
 * `chrome-inset` above the window's. Each play
 * reads only what a person sees: the computed look and the boxes of the two surfaces.
 */
import { SPACING } from "@notorious/ui";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectEqual, expectNear, expectTrue, StoryCheckError } from "./assertions.ts";
import { host, settledIn, until } from "./chatPlays.ts";
import type { ChatStoryArgs } from "./chatStory.tsx";
import type { PlayContext } from "./storyTypes.ts";

type Context = PlayContext<ChatStoryArgs>;

/**
 * The Layers panel's shell and the chat's backplate, with the Layers panel opened and settled.
 */
async function bothSurfaces(
  context: Context,
): Promise<
  {
    readonly panel: HTMLElement;
    readonly shell: HTMLElement;
    readonly island: HTMLElement;
  }
> {
  expectTrue(await settledIn(context, "docked"), "the chat is docked");
  useBoardStore.getState().setLayersOpen(true);
  expectTrue(
    await until(() => document.querySelector("[data-layers-panel]") !== null),
    "the Layers panel opened",
  );
  const panel = document.querySelector<HTMLElement>("[data-layers-panel]");
  const shell = panel?.querySelector<HTMLElement>(".nui-docked-panel__shell");
  const island = context.canvasElement.querySelector<HTMLElement>(
    "[data-chat-backplate]",
  );
  if (
    panel === null || shell === null || shell === undefined || island === null
  ) {
    throw new StoryCheckError(
      "the Layers panel's shell and the chat's backplate are drawn",
    );
  }
  // The slide in ends before anything is measured.
  await Promise.all(
    panel.getAnimations({ subtree: true }).map((motion) => motion.finished),
  );
  return { panel, shell, island };
}

/**
 * The look of `element` that makes a panel one of the family: corner radii, fill and shadow. The
 * edge is checked on the island alone (the panel draws its edge in the shadow ring and the kit adds a
 * border in forced colors; the island carries the transparent border). The blur is left out: the
 * panels blur only the uniform window ground, which the island does not need.
 */
function lookOf(element: HTMLElement): Record<string, string> {
  const style = getComputedStyle(element);
  return {
    topStart: style.borderStartStartRadius,
    topEnd: style.borderStartEndRadius,
    bottomStart: style.borderEndStartRadius,
    bottomEnd: style.borderEndEndRadius,
    fill: style.backgroundColor,
    shadow: style.boxShadow,
  };
}

/**
 * Whether a computed color has any opacity: `rgba(0, 0, 0, 0)` and `transparent` have none.
 */
function hasColor(color: string): boolean {
  const alpha = /rgba?\([^)]*?,\s*([0-9.]+)\)$/.exec(color)?.[1];
  return color !== "transparent" &&
    (alpha === undefined || parseFloat(alpha) > 0);
}

/**
 * The island is a real surface, which equal looks alone would not prove (two transparent, shadowless
 * boxes are equal): it has a fill, a shadow, a radius above zero, and the 1px edge a contrast
 * theme paints.
 */
function isARealSurface(island: HTMLElement): void {
  const style = getComputedStyle(island);
  expectTrue(
    hasColor(style.backgroundColor),
    `the island has a fill, not ${style.backgroundColor}`,
  );
  expectTrue(
    style.boxShadow !== "none" && style.boxShadow !== "",
    "the island has a shadow",
  );
  expectTrue(
    parseFloat(style.borderStartStartRadius) > 0,
    "the island has rounded corners",
  );
  expectEqual(style.borderTopWidth, "1px", "the island has the kit's 1px edge");
  expectEqual(
    style.borderTopStyle,
    "solid",
    "the edge is drawn, transparent unless forced colors",
  );
}

/**
 * Beside the Layers panel, in this theme and direction: the chat's island has the panel's radius
 * (`radius-island`), fill and shadow, and is a real surface with an edge; the same top; a foot `chrome-inset` above
 * the window's; the same inset from its end of the window as the panel has from the board's end; and the title row, the messages and the
 * composer sit inside it.
 */
export async function dockedChatSharesTheShell(
  context: Context,
): Promise<void> {
  const { panel, shell, island } = await bothSurfaces(context);
  const page = context.canvasElement.ownerDocument.documentElement;
  const rtl = getComputedStyle(page).direction === "rtl";
  const radius = parseFloat(
    getComputedStyle(page).getPropertyValue("--radius-island"),
  );
  expectTrue(radius > 0, "the radius token is read");
  isARealSurface(island);
  expectTrue(
    hasColor(getComputedStyle(shell).backgroundColor),
    "the panel's fill is read",
  );
  const chat = lookOf(island);
  const family = lookOf(shell);
  for (const [name, value] of Object.entries(family)) {
    expectEqual(
      chat[name] ?? "",
      value,
      `the chat's ${name} is the panel's`,
    );
  }
  expectNear(
    parseFloat(chat["topStart"] ?? ""),
    radius,
    0.5,
    "the radius is radius-island",
  );
  const own = island.getBoundingClientRect();
  const beside = panel.getBoundingClientRect();
  // The column stands the window's full height (ADR-0631), so the island is `chrome-inset` from
  // the window's top, as it is from its end and foot, while the panel stays under the board's bar.
  expectNear(
    own.top,
    SPACING["chrome-inset"],
    1,
    "the island is chrome-inset from the window's top",
  );
  expectTrue(own.top < beside.top, "the island starts above the panel, which sits under the bar");
  // The chat is the one family member that keeps the full height on purpose: no zoom stack is in
  // its column, and it is the main place of work, so its foot is `chrome-inset` above the window's.
  expectNear(
    page.clientHeight - own.bottom,
    SPACING["chrome-inset"],
    1,
    "chrome-inset above the foot",
  );
  expectTrue(
    own.bottom > beside.bottom,
    "the island runs lower than the panel, which clears the zoom stack",
  );
  insetFromTheEnd(context, own, beside, rtl);
}

/**
 * The island is `chrome-inset` from the window's end, the panel is the same from the board card's
 * end, and the island sits inside the reserved column with its parts inside it.
 */
function insetFromTheEnd(
  context: Context,
  own: DOMRect,
  beside: DOMRect,
  rtl: boolean,
): void {
  const page = context.canvasElement.ownerDocument.documentElement;
  const column = host(context)?.getBoundingClientRect();
  expectTrue(column !== undefined, "the column is drawn");
  if (column === undefined) return;
  const inset = SPACING["chrome-inset"];
  expectNear(
    rtl ? own.left : page.clientWidth - own.right,
    inset,
    1,
    "inset from the window's end",
  );
  // The panel is `chrome-inset` in from the board card's end, as the chat's island is from the
  // window's end, which is where the chat's own card would end.
  const card = context.canvasElement.querySelector(".nui-canvas")
    ?.getBoundingClientRect();
  expectTrue(card !== undefined, "the board card is drawn");
  if (card === undefined) return;
  expectNear(
    rtl ? beside.left - card.left : card.right - beside.right,
    inset,
    1,
    "the panel is chrome-inset from the board card's end",
  );
  // The reserved column is the whole of it: the island sits in it and the strip does not change.
  expectTrue(
    own.left >= column.left - 1 && own.right <= column.right + 1,
    "inside the column",
  );
  insideTheIsland(context, own);
}

/**
 * The title row, the first message and the composer stay inside the island's box.
 */
function insideTheIsland(context: Context, island: DOMRect): void {
  const parts = [
    ...context.canvasElement.querySelectorAll<HTMLElement>(
      "[data-chat-pills] [data-chat-pill], [data-chat-title], [data-chat-composer-slot]",
    ),
  ];
  expectTrue(parts.length >= 3, "the row's parts and the composer are drawn");
  for (const part of parts) {
    const box = part.getBoundingClientRect();
    expectTrue(
      box.left >= island.left - 1 && box.right <= island.right + 1 &&
        box.top >= island.top - 1 && box.bottom <= island.bottom + 1,
      "a part of the chat stays inside the island",
    );
  }
}

/**
 * On a screen with no board (Home), the island is `chrome-inset` from the column's top (the window's top), and is `chrome-inset` from the window's foot and the
 * window's end, with the panels' radius and shadow.
 */
export async function dockedIslandWithNoBoard(context: Context): Promise<void> {
  expectTrue(await settledIn(context, "docked"), "the chat is docked");
  const island = context.canvasElement.querySelector<HTMLElement>(
    "[data-chat-backplate]",
  );
  const column = host(context)?.getBoundingClientRect();
  expectTrue(
    island !== null && column !== undefined,
    "the island and the column are drawn",
  );
  if (island === null || column === undefined) return;
  const page = context.canvasElement.ownerDocument.documentElement;
  const rtl = getComputedStyle(page).direction === "rtl";
  const inset = SPACING["chrome-inset"];
  isARealSurface(island);
  const own = island.getBoundingClientRect();
  // The column starts at the window's top (ADR-0631), and the island is `chrome-inset` from it.
  expectNear(own.top - column.top, inset, 1, "the island is chrome-inset from the column's top");
  expectNear(
    column.bottom - own.bottom,
    inset,
    1,
    "chrome-inset from the window's foot",
  );
  expectNear(
    rtl ? own.left : page.clientWidth - own.right,
    inset,
    1,
    "chrome-inset from the end",
  );
  const radius = parseFloat(
    getComputedStyle(page).getPropertyValue("--radius-island"),
  );
  expectNear(
    parseFloat(getComputedStyle(island).borderStartStartRadius),
    radius,
    0.5,
    "radius",
  );
  expectTrue(
    getComputedStyle(island).boxShadow !== "none",
    "the island has the float shadow",
  );
}

/**
 * A window that draws its own frame (ADR-0631): the caption buttons float at the window's end above
 * the docked column, the title bar draws none of its own, the strip above the column is a drag
 * strip, and the column's island starts below the buttons (the bar's height), not `chrome-inset`
 * from the top.
 */
export async function captionsFloatOverTheColumn(context: Context): Promise<void> {
  expectTrue(await settledIn(context, "docked"), "the chat is docked");
  const page = context.canvasElement.ownerDocument;
  expectTrue(
    await until(() => page.querySelector("[data-title-captions]") !== null),
    "the caption buttons float over the column",
  );
  // The buttons' box is the window's top end, as wide as the column; the bar draws none of its own.
  const floated = page.querySelector("[data-title-captions]")?.getBoundingClientRect();
  const column = host(context)?.getBoundingClientRect();
  const bar = page.querySelector("[data-titlebar]")?.getBoundingClientRect();
  expectTrue(floated !== undefined && column !== undefined && bar !== undefined, "parts drawn");
  if (floated === undefined || column === undefined || bar === undefined) return;
  expectNear(floated.top, 0, 1, "the buttons are at the window's top");
  expectNear(floated.right, page.documentElement.clientWidth, 1, "and at the window's end");
  expectNear(floated.left, column.left, 1, "over the column's width");
  expectEqual(
    page.querySelector("[data-titlebar] .nui-caption-buttons:not([data-title-captions] *)"),
    null,
    "the bar draws no buttons of its own",
  );
  // The strip above the buttons is the window's to drag, and the island clears the buttons.
  expectTrue(page.querySelector("[data-title-drag]") !== null, "the strip above is a drag strip");
  const island = context.canvasElement.querySelector("[data-chat-backplate]")
    ?.getBoundingClientRect();
  expectNear(island?.top ?? Number.NaN, bar.height, 1, "the island starts below the buttons");
  expectNear(bar.right, column.left, 1, "the bar still ends at the column's edge");
}
