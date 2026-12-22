/// <reference lib="dom" />
/**
 * @module
 * Play steps for the plain link card in each state its spec lists (link-card.md section 5), on
 * the stand-in canvas of `LinkCardStatesStory`: no title, a very long title and address, no room
 * for a picture, the picture being read, the picture read, the Load preview and Refresh preview
 * asks, previews off, the picture arriving without moving anything, and the same under reduced
 * motion. Pressed and Focus are held on the card's Open button and on the asks.
 */
import { DURATION } from "@notorious/ui/motion";
import { expectDefined, expectEqual, expectNear, expectTrue } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";
import { expectPressed, tokenValue } from "./pressedChecks.ts";
import { withReducedMotion } from "./storyMotion.ts";
import { ARRIVAL_DELAY } from "./linkCardStatesStory.tsx";

/**
 * The card of the case `name`, once it is drawn.
 */
async function caseCard(name: string): Promise<HTMLElement> {
  const find = () => document.querySelector<HTMLElement>(`[data-case="${name}"] [data-link-card]`);
  await waitUntil(() => find() !== null, `the ${name} card`);
  return expectDefined(find() ?? undefined, `the ${name} card`);
}

/**
 * The part of a card marked `attribute`.
 */
function part(card: HTMLElement, attribute: string): HTMLElement {
  return expectDefined(
    card.querySelector<HTMLElement>(`[${attribute}]`) ?? undefined,
    `the card's ${attribute}`,
  );
}

/**
 * How many lines `element` shows, from its height over its line height.
 */
function linesShown(element: HTMLElement): number {
  const line = parseFloat(getComputedStyle(element).lineHeight);
  return Math.round(element.getBoundingClientRect().height / line);
}

/**
 * Checks that no spinner is drawn in `card` and nothing in it is animating.
 */
function expectNoSpinner(card: HTMLElement, what: string): void {
  expectEqual(card.querySelectorAll('[role="progressbar"], [class*="spin"]').length, 0, what);
  expectEqual(card.getAnimations({ subtree: true }).length, 0, `${what} animates nothing`);
}

/**
 * A page with no title of its own is named by its site; a very long title and address stay in
 * their clamps and inside the card; a card stored at the old size shows no picture; the card with
 * previews off has no picture and no ask.
 */
export async function textStatesHold(): Promise<void> {
  const plain = await caseCard("no-title");
  expectEqual(
    part(plain, "data-link-title").textContent,
    plain.getAttribute("aria-label"),
    "the site names a card with no title",
  );
  expectTrue(
    (part(plain, "data-link-site").textContent ?? "").includes("example.com"),
    "the site row shows the site",
  );
  const long = await caseCard("long");
  const box = long.getBoundingClientRect();
  expectEqual(box.width, 322, "a long title never widens the card");
  expectEqual(box.height, 258, "a long title never heightens the card");
  expectTrue(linesShown(part(long, "data-link-title")) <= 2, "the title keeps to two lines");
  expectTrue(linesShown(part(long, "data-link-description")) <= 4, "the address keeps to four");
  expectTrue(long.scrollWidth <= long.clientWidth, "nothing spills past the card's side");
  const room = await caseCard("no-room");
  expectEqual(room.querySelectorAll("[data-link-picture], img").length, 0, "no room: no picture");
  expectEqual(room.hasAttribute("data-link-preview"), false, "no room: not marked as previewed");
  const off = await caseCard("off");
  expectEqual(off.querySelectorAll("[data-link-picture], img, [data-link-ask]").length, 0, "off");
}

/**
 * While the picture is being read its place is a skeleton in the final 4:3 size, in the kit's
 * `skeleton` color, with no spinner; once read, the picture fills it.
 */
export async function pictureLoadsInPlace(): Promise<void> {
  const loading = await caseCard("loading");
  const place = part(loading, 'data-link-picture="loading"');
  expectEqual(
    getComputedStyle(place).backgroundColor,
    tokenValue("background-color", "skeleton"),
    "the skeleton color",
  );
  const box = place.getBoundingClientRect();
  expectNear(box.width / box.height, 4 / 3, 0.02, "the skeleton's 4:3 shape");
  expectNoSpinner(loading, "the loading card");
  const ready = await caseCard("ready");
  const image = expectDefined(ready.querySelector("img") ?? undefined, "the picture");
  await waitUntil(() => getComputedStyle(image).opacity === "1", "the picture shown");
  const shown = ready.querySelector("[data-link-picture]")?.getBoundingClientRect();
  expectNear(shown?.height ?? 0, box.height, 0.5, "the picture is as tall as its skeleton");
}

/**
 * Reads the card with a picture, as it is drawn at 100%, in CSS pixels: its box, its picture's
 * inset, size and corners, the site row's mark, the title's size and weight and the open button's
 * size and place, for the side by side with Miro's measured card (docs/research/miro/link-card.md).
 * The numbers are published as `globalThis.notoriousLinkCardMeasure` for the parity notes.
 */
export async function measureTheCard(): Promise<void> {
  // The card, each part read as a rectangle from the card's corner, and the type it is set in.
  const card = await caseCard("ready");
  await waitUntil(() => card.querySelector("img") !== null, "the picture");
  const box = card.getBoundingClientRect();
  const within = (element: HTMLElement) => {
    const rect = element.getBoundingClientRect();
    return {
      left: rect.left - box.left,
      top: rect.top - box.top,
      width: rect.width,
      height: rect.height,
    };
  };
  const style = (element: HTMLElement) => getComputedStyle(element);
  const title = part(card, "data-link-title");
  const site = part(card, "data-link-site");
  const open = part(card, "data-link-open");
  const picture = part(card, "data-link-picture");
  const measure = {
    card: { width: box.width, height: box.height, radius: style(card).borderTopLeftRadius },
    edge: style(card).borderTopWidth,
    picture: { ...within(picture), radius: style(picture).borderTopLeftRadius },
    siteRow: { ...within(site), fontSize: style(site).fontSize },
    mark: within(part(site, "aria-hidden")),
    title: { ...within(title), fontSize: style(title).fontSize, weight: style(title).fontWeight },
    open: { ...within(open), radius: style(open).borderTopLeftRadius },
  };
  Reflect.set(globalThis, "notoriousLinkCardMeasure", measure);
}

/**
 * A title of 10,000 characters and a picture 1 pixel wide and 20,000 tall change nothing about the
 * card: it keeps the size it is stored at, the title keeps its two lines, the picture keeps its
 * 4:3 place and is cropped to it, and nothing spills past the card (link card issue #1880).
 */
export async function hostileTitleAndPictureKeepTheBox(): Promise<void> {
  const card = await caseCard("hostile");
  const image = expectDefined(card.querySelector("img") ?? undefined, "the picture");
  await waitUntil(() => image.naturalHeight > 0, "the picture decoded");
  await waitUntil(() => getComputedStyle(image).opacity === "1", "the picture shown");
  const box = card.getBoundingClientRect();
  expectEqual(box.width, 322, "the card's width");
  expectEqual(box.height, 484, "the card's height");
  const place = part(card, "data-link-picture").getBoundingClientRect();
  expectNear(place.width / place.height, 4 / 3, 0.02, "the picture keeps its 4:3 place");
  const shown = image.getBoundingClientRect();
  expectTrue(
    shown.width <= place.width + 0.5 && shown.height <= place.height + 0.5,
    "the picture is cropped to its place",
  );
  expectTrue(linesShown(part(card, "data-link-title")) <= 2, "the title keeps its two lines");
  expectTrue(card.scrollWidth <= card.clientWidth, "nothing spills past the card's side");
  expectTrue(card.scrollHeight <= card.clientHeight, "nothing spills past the card's foot");
}

/**
 * The asks: Load preview on a card nothing is kept for, Refresh preview on one that has a preview.
 * Each is a button inside the card, named by its words.
 */
export async function asksAreButtons(): Promise<void> {
  for (
    const [name, kind, label] of [
      ["ask-load", "load", "Load preview"],
      ["ask-refresh", "refresh", "Refresh preview"],
    ] as const
  ) {
    const card = await caseCard(name);
    const ask = part(card, `data-link-ask="${kind}"`);
    expectTrue(ask instanceof HTMLButtonElement, `${label} is a button`);
    expectEqual(ask.getAttribute("aria-label"), label, `${label} is named`);
    const inside = card.getBoundingClientRect();
    const place = ask.getBoundingClientRect();
    expectTrue(
      place.left >= inside.left && place.right <= inside.right && place.top >= inside.top,
      `${label} sits inside the card`,
    );
  }
}

/**
 * Pressed, the card's Open button and an ask take the pressed fill and scale every button takes.
 */
export async function buttonsTakeThePressedFill(): Promise<void> {
  const card = await caseCard("ask-refresh");
  await expectPressed(part(card, "data-link-open"), "accent-pressed", true, "Open");
  await expectPressed(part(card, "data-link-ask"), "accent-pressed", true, "Refresh preview");
}

/**
 * The keyboard on the card's Open button or an ask draws the focus ring on it.
 */
export async function buttonsShowFocus(): Promise<void> {
  const card = await caseCard("ask-load");
  for (const attribute of ["data-link-open", "data-link-ask"]) {
    const button = part(card, attribute);
    button.focus({ focusVisible: true });
    expectTrue(document.activeElement === button, `${attribute} has the keyboard`);
    const style = getComputedStyle(button);
    expectEqual(style.outlineStyle, "solid", `${attribute} draws a ring`);
    expectEqual(style.outlineWidth, "2px", `${attribute}'s ring is 2px`);
    button.blur();
  }
}

/**
 * The arriving card's picture lands in the place its skeleton held: neither the card nor the
 * picture's place moves or changes size, and the picture is fully shown by the end.
 */
export async function pictureArrivesWithoutShift(): Promise<void> {
  const card = await caseCard("arriving");
  const place = part(card, "data-link-picture");
  const before = { card: card.getBoundingClientRect(), place: place.getBoundingClientRect() };
  await waitUntil(() => card.querySelector("img") !== null, "the picture arrives");
  const image = expectDefined(card.querySelector("img") ?? undefined, "the picture");
  const style = getComputedStyle(image);
  expectEqual(style.transitionProperty, "opacity", "only opacity changes");
  expectEqual(
    style.transitionDuration,
    `${DURATION["duration-swap"] / 1000}s`,
    "over duration-swap",
  );
  await waitUntil(() => getComputedStyle(image).opacity === "1", "the picture fully shown");
  const after = { card: card.getBoundingClientRect(), place: place.getBoundingClientRect() };
  for (const key of ["x", "y", "width", "height"] as const) {
    expectEqual(after.card[key], before.card[key], `the card's ${key} did not change`);
    expectEqual(after.place[key], before.place[key], `the picture's place ${key} did not change`);
  }
}

/**
 * With motion reduced the picture takes its place in one frame: no transition runs on it.
 */
export async function pictureArrivesAtOnceWhenReduced(): Promise<void> {
  await withReducedMotion(async () => {
    const card = await caseCard("arriving");
    await waitUntil(() => card.querySelector("img") !== null, "the picture arrives");
    const image = expectDefined(card.querySelector("img") ?? undefined, "the picture");
    expectEqual(getComputedStyle(image).transitionProperty, "none", "no transition");
    await waitUntil(() => getComputedStyle(image).opacity === "1", "the picture shown");
    expectEqual(image.getAnimations().length, 0, "nothing animates");
    await new Promise((resolve) => setTimeout(resolve, ARRIVAL_DELAY));
  });
}
