/// <reference lib="dom" />
/**
 * @module
 * The people bar's plays (#151, ADR-0152), on the chrome story with a set number of others on the
 * board (`storyPeople`: an agent first, then people): three avatars at most, people before the
 * agent, each ringed in its session's color and the agent's with the agent glyph, and "+N" for
 * the rest, 8 pixels in from the board's top end. With five on the board, "+2" lists all five;
 * an avatar's menu goes to that person's cursor and follows them; and the arrow keys move along
 * the bar, but through the rows of an avatar's open menu. The bar's sizes, its idle fade and its
 * focus ring are the kit's tokens (#1182): `space-1` padding, 48 high (an island), 32 buttons with a
 * `stroke-emphasis` ring, "+N" as tall as an avatar, and the kit's focus ring with its gap.
 */
import { sessionColor } from "../../packages/app/src/sessionColor.ts";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import {
  expectDefined,
  expectEqual,
  expectNear,
  expectTrue,
  StoryCheckError,
} from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { chromeReady, menuNamed, menuRow, pressWithMouse } from "./chromePlays.ts";
import { storyPeople } from "./chromeStory.tsx";
import { pressInMenu } from "./menuPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { SHOWN_PRESENCE } from "../../packages/plugin-presence/src/presenceShown.ts";

/**
 * The bar's avatar buttons, in the order drawn.
 */
function avatars(): HTMLElement[] {
  return [
    ...document.querySelectorAll<HTMLElement>(
      "[data-slot='people-bar'] [data-person]",
    ),
  ]
    .filter((avatar) => !avatar.hasAttribute("data-leaving") && !avatar.hasAttribute("data-own"));
}

/**
 * The "+N" button, or null when everyone is shown.
 */
function moreButton(): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    "[data-slot='people-bar'] [data-people-more]",
  );
}

/**
 * Checks `avatar` is ringed in its session's color.
 */
function expectRinged(avatar: HTMLElement): void {
  const probe = document.createElement("span");
  probe.style.color = sessionColor(avatar.dataset["person"] ?? "");
  document.body.append(probe);
  const wanted = getComputedStyle(probe).color;
  probe.remove();
  expectEqual(
    getComputedStyle(avatar).borderTopColor,
    wanted,
    `${avatar.title}'s ring`,
  );
  expectEqual(
    getComputedStyle(avatar).borderTopWidth,
    "2px",
    `${avatar.title}'s ring width`,
  );
}

/**
 * Checks the bar's sizes come from the kit's tokens (#1182): padded `space-1` (4) inside its 1px
 * edge, an island 48 high (design 2.1.5) around 32 buttons; the idle fade over `duration-fast` (120 ms); "+N" exactly
 * as tall as an avatar button and at least as wide; and every part on the kit's focus class.
 */
function expectTokenSizes(): void {
  const bar = expectDefined(
    document.querySelector<HTMLElement>("[data-slot='people-bar']") ??
      undefined,
    "the bar",
  );
  expectEqual(getComputedStyle(bar).paddingTop, "4px", "the bar pads space-1");
  // Layout sizes, not the drawn box: an avatar still growing in is scaled down.
  expectEqual(bar.offsetHeight, 48, "the bar's height: an island, `island-size` 48");
  const parts = [...bar.querySelectorAll<HTMLElement>("[data-people-item]")];
  for (const part of parts) {
    expectTrue(
      part.classList.contains("nui-focus"),
      `${part.title} takes the kit's focus`,
    );
    expectEqual(part.offsetHeight, 32, `${part.title}'s height`);
  }
  const avatar = expectDefined(avatars()[0], "an avatar");
  expectEqual(
    getComputedStyle(avatar).transitionDuration,
    "0.12s",
    "the idle fade's duration",
  );
  const more = moreButton();
  if (more === null) return;
  expectEqual(
    more.offsetHeight,
    avatar.offsetHeight,
    "+N as tall as an avatar",
  );
  expectTrue(
    more.offsetWidth >= avatar.offsetWidth,
    "+N at least as wide as an avatar",
  );
}

/**
 * Checks `part`, focused from the keyboard, draws the kit's focus ring (#1182): a
 * `focus-ring-gap` in the bar's card color, then the `ring`, as box shadows, and no outline
 * that would touch the person's color.
 */
function expectKitFocus(part: HTMLElement): void {
  expectTrue(part.matches(":focus-visible"), `${part.title} shows its focus`);
  const style = getComputedStyle(part);
  // The gap is the ground's color, the island's material being frosted glass, so it is a solid
  // color 2 wide (`focus-ring-gap`), then the ring 4 out.
  expectTrue(
    /^rgb\(\d+, \d+, \d+\) 0px 0px 0px 2px,/.test(style.boxShadow),
    `${part.title}'s gap: ${style.boxShadow}`,
  );
  expectTrue(
    style.boxShadow.includes("0px 0px 0px 4px"),
    `${part.title}'s ring`,
  );
  expectEqual(style.outlineOffset, "2px", `${part.title}'s outline offset`);
}

/**
 * The play for a board with `count` others: as many avatars as fit, people before the agent,
 * each ringed, and "+N" counting the rest.
 */
export function peopleBarShows(count: number): () => Promise<void> {
  return async () => {
    await chromeReady();
    await waitUntil(
      () => avatars().length === Math.min(count, 3),
      "the avatars",
    );
    // People come before the agent, and every avatar is ringed in its session's color.
    const shown = avatars();
    const people = storyPeople(count);
    const firstPerson = people.find((peer) => peer.kind === "person");
    if (firstPerson !== undefined) {
      expectEqual(
        shown[0]?.dataset["person"],
        firstPerson.session,
        "people come first",
      );
    }
    shown.forEach(expectRinged);
    expectTokenSizes();
    // Three or fewer show the agent and no count; more show three and count the rest.
    const agent = shown.find((avatar) => avatar.dataset["kind"] === "agent");
    if (count <= 3) {
      expectTrue(agent !== undefined, "the agent is shown");
      expectTrue(
        agent?.getAttribute("aria-label")?.endsWith(", agent") === true,
        "named agent",
      );
      expectEqual(moreButton(), null, "no count");
    } else {
      expectEqual(
        moreButton()?.textContent?.trim(),
        `+${count - 3}`,
        "the count",
      );
    }
    // The bar keeps the corner's place, `chrome-inset` 8 in from the board's top end.
    const bar = expectDefined(
      document.querySelector<HTMLElement>("[data-board-presence]") ?? undefined,
      "the bar's corner",
    ).getBoundingClientRect();
    const board = (await settledHarness()).canvas.getBoundingClientRect();
    expectNear(board.right - bar.right, 8, 1, "the bar from the right edge");
    expectNear(bar.top - board.top, 8, 1, "the bar from the top edge");
  };
}

/**
 * Five others: "+2" lists all five, Escape closes the list; an avatar's Go to their cursor
 * centers the view on that person's pointer and Follow follows them; the arrows move along the
 * bar.
 */
export async function personMenuRuns(): Promise<void> {
  await chromeReady();
  await waitUntil(() => moreButton() !== null, "the count");
  const more = expectDefined(moreButton() ?? undefined, "+2");
  expectEqual(more.textContent?.trim(), "+2", "five others show three and +2");
  // A real press focuses the button it lands on; the synthetic one does not, so focus it first.
  more.focus();
  await pressWithMouse(more);
  await waitUntil(
    () => menuNamed("Everyone on this board") !== null,
    "the list",
  );
  // Each row draws the person's avatar, its initials before the name, so a row is found by
  // the name anywhere in it.
  const list = expectDefined(
    menuNamed("Everyone on this board") ?? undefined,
    "the list",
  );
  const rows = [...list.querySelectorAll("[role^='menuitem']")].map((row) => row.textContent ?? "");
  expectEqual(rows.length, 5, "a row for each of the five");
  for (const peer of storyPeople(5)) {
    expectTrue(
      rows.some((row) => row.includes(peer.name)),
      `${peer.name} is listed`,
    );
  }
  // Escape closes the list and gives the keyboard back to "+2".
  await pressInMenu("Escape");
  await waitUntil(
    () => menuNamed("Everyone on this board") === null,
    "the list closed",
  );
  expectEqual(document.activeElement, more, "the keyboard back on +2");
  await goesToCursor();
  await followsFromMenu();
  await arrowsMove();
  await arrowsStayInTheMenu();
}

/**
 * Arrow Down in an avatar's open menu moves to the menu's next row and never along the bar
 * behind it (#1244): the menu is drawn inside the bar, so its keys reach the bar's own handler.
 */
async function arrowsStayInTheMenu(): Promise<void> {
  const avatar = expectDefined(avatars()[0], "Ayo's avatar");
  // The menu the step before closed leaves over one beat; wait it out so the press opens a new
  // one that takes the keyboard, not the one on its way out.
  await waitUntil(() => menuNamed("Ayo") === null, "the earlier menu gone");
  avatar.focus();
  await pressWithMouse(avatar);
  await waitUntil(() => menuNamed("Ayo") !== null, "Ayo's menu");
  await animationFrames(3);
  const menu = expectDefined(menuNamed("Ayo") ?? undefined, "Ayo's menu");
  const row = () => document.activeElement?.closest("[role^='menuitem']") ?? null;
  // The menu takes the keyboard on its first row, or on the first Arrow Down.
  if (row() === null) await pressInMenu("ArrowDown");
  const first = expectDefined(
    row() ?? undefined,
    "a row of Ayo's menu has the keyboard",
  );
  await pressInMenu("ArrowDown");
  const next = row();
  expectTrue(
    next !== null && menu.contains(next),
    "Arrow Down keeps the keyboard in the menu",
  );
  expectTrue(next !== first, "Arrow Down moves to another row");
  await pressInMenu("Escape");
  await waitUntil(() => menuNamed("Ayo") === null, "Ayo's menu closed");
}

/**
 * The first avatar's Go to their cursor puts that person's pointer in the middle of the view.
 */
async function goesToCursor(): Promise<void> {
  // Find Ayo and check the first avatar is theirs.
  const ayo = expectDefined(
    storyPeople(5).find((peer) => peer.name === "Ayo"),
    "Ayo",
  );
  const avatar = expectDefined(avatars()[0], "the first avatar");
  expectEqual(avatar.dataset["person"], ayo.session, "Ayo is first");
  // Open Ayo's menu with a press and choose Go to their cursor.
  await pressWithMouse(avatar);
  await waitUntil(() => menuNamed("Ayo") !== null, "Ayo's menu");
  await pressWithMouse(menuRow("Go to their cursor"));
  const { canvas } = await settledHarness();
  const cursor = expectDefined(ayo.cursor ?? undefined, "Ayo's pointer");
  // The board point at the middle of the canvas under the camera as it is now.
  const middle = () => {
    const camera = useBoardStore.getState().camera;
    if (camera === null) throw new StoryCheckError("no camera");
    return {
      x: camera.x + canvas.clientWidth / 2 / camera.zoom,
      y: camera.y + canvas.clientHeight / 2 / camera.zoom,
    };
  };
  await waitUntil(
    () =>
      Math.abs(middle().x - cursor.x) < 1 &&
      Math.abs(middle().y - cursor.y) < 1,
    "the view centered on Ayo's pointer",
  );
}

/**
 * Follow from Ayo's menu follows Ayo; the menu then offers Stop following, which stops it.
 */
async function followsFromMenu(): Promise<void> {
  const avatar = expectDefined(avatars()[0], "Ayo's avatar");
  await pressWithMouse(avatar);
  await waitUntil(() => menuNamed("Ayo") !== null, "Ayo's menu");
  await pressWithMouse(menuRow("Follow"));
  await waitUntil(
    () => SHOWN_PRESENCE.shown.following?.name === "Ayo",
    "following Ayo",
  );
  await animationFrames(2);
  await pressWithMouse(avatar);
  await waitUntil(() => menuNamed("Ayo") !== null, "Ayo's menu again");
  await pressWithMouse(menuRow("Stop following"));
  await waitUntil(
    () => SHOWN_PRESENCE.shown.following === null,
    "stopped following",
  );
}

/**
 * The bar is one Tab stop; the right arrow moves to the next avatar, End to the person's own
 * avatar last, and the left arrow back to "+2".
 */
async function arrowsMove(): Promise<void> {
  const stops = [
    ...document.querySelectorAll("[data-slot='people-bar'] [data-people-item]"),
  ]
    .filter((part) => part.getAttribute("tabindex") === "0");
  expectEqual(stops.length, 1, "one Tab stop");
  const first = expectDefined(avatars()[0], "the first avatar");
  // The menu just closed gives the keyboard back on its own first; then the first avatar takes it.
  await animationFrames(3);
  first.focus();
  expectEqual(
    document.activeElement,
    first,
    "the first avatar has the keyboard",
  );
  const key = (name: string) =>
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: name,
        bubbles: true,
        cancelable: true,
      }),
    );
  key("ArrowRight");
  await animationFrames(1);
  expectEqual(document.activeElement, avatars()[1], "the right arrow moves on");
  expectKitFocus(expectDefined(avatars()[1], "the second avatar"));
  key("End");
  await animationFrames(1);
  expectEqual(
    document.activeElement,
    ownAvatar(),
    "End goes to the person's own avatar",
  );
  key("ArrowLeft");
  await animationFrames(1);
  expectEqual(
    document.activeElement,
    moreButton(),
    "the left arrow goes back to +2",
  );
  expectKitFocus(expectDefined(moreButton() ?? undefined, "+2"));
  expectEqual(
    moreButton()?.getAttribute("tabindex"),
    "0",
    "the Tab stop follows the focus",
  );
}

/**
 * The person's own avatar, drawn last, or null.
 */
export function ownAvatar(): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    "[data-slot='people-bar'] [data-own]",
  );
}
