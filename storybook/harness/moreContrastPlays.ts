/// <reference lib="dom" />
/**
 * @module
 * The More contrast setting on a screen (#2964): the page's contrast policy has marked the root,
 * the borders, secondary text and focus rings in the page's own cascade are their `-more` tokens,
 * each pair holds its ratio against the surface it sits on (read from the computed colors, in the
 * theme the story is drawn in), and the screen's own parts wear them: some element has the
 * stronger edge, some text the stronger secondary color.
 */
import { expectTrue } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";

/**
 * Channels 0 to 255 of a CSS color written `rgb(...)` or `rgba(...)`, or null.
 */
function channelsOf(color: string): [number, number, number] | null {
  const found = /^rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)/.exec(color);
  return found === null ? null : [Number(found[1]), Number(found[2]), Number(found[3])];
}

/**
 * A color's relative luminance, as WCAG 2 defines it.
 */
function luminance(channels: readonly number[]): number {
  const [red = 0, green = 0, blue = 0] = channels.map((value) => {
    const unit = value / 255;
    return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/**
 * The contrast ratio of two colors written as CSS.
 */
function ratio(one: string, other: string): number {
  const first = channelsOf(one);
  const second = channelsOf(other);
  expectTrue(first !== null && second !== null, `not a color: ${one} or ${other}`);
  if (first === null || second === null) return 0;
  const [high = 0, low = 0] = [luminance(first), luminance(second)].sort(
    (lighter, darker) => darker - lighter,
  );
  return (high + 0.05) / (low + 0.05);
}

/**
 * A token on the root as the page resolves it, as a computed `rgb(...)` color.
 */
export function resolved(token: string): string {
  const probe = document.createElement("span");
  probe.style.color = `var(--${token})`;
  document.body.append(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color;
}

/**
 * Whether some element of `page` satisfies `wears` on its computed style.
 */
function someElement(page: Document, wears: (style: CSSStyleDeclaration) => boolean): boolean {
  for (const element of page.body.querySelectorAll("*")) {
    if (wears(getComputedStyle(element))) return true;
  }
  return false;
}

/**
 * Every ground the app draws text and edges on, as tokens.
 */
const GROUNDS = [
  "background",
  "card",
  "popover",
  "muted",
  "accent",
  "secondary",
  "secondary-hover",
  "sidebar-accent",
  "accent-on-ground",
  "accent-pressed",
  "accent-on-ground-pressed",
  "canvas",
];

/**
 * A switch's computed colors read against each other: its off track, its knob, and the on track
 * (the `primary` the kit paints a checked switch with), in the theme the story is drawn in. The
 * knob against the off track and the on track against the off track each hold 3:1 (WCAG 1.4.11),
 * where the stepped up tokens alone left them 1.6:1 and 2.5:1.
 */
export async function holdsSwitchContrast(offSwitch: Element, where: string): Promise<void> {
  // The track fades to its off color over `duration-fast`: it is read once it has settled.
  await waitUntil(
    () => getComputedStyle(offSwitch).backgroundColor === resolved("border-more"),
    `${where}: the off track settles to border-more`,
  );
  const thumb = offSwitch.querySelector(".nui-switch__thumb");
  expectTrue(thumb !== null, `${where}: the switch has its knob`);
  if (thumb === null) return;
  const track = getComputedStyle(offSwitch).backgroundColor;
  const knob = getComputedStyle(thumb).backgroundColor;
  const on = resolved("primary");
  expectTrue(ratio(knob, track) >= 3, `${where}: the off knob ${knob} against its track ${track}`);
  expectTrue(ratio(on, track) >= 3, `${where}: the on track ${on} against the off track ${track}`);
}

/**
 * An on switch's computed colors read against each other: the knob against the on track holds 3:1,
 * in the theme the story is drawn in, so an on switch is told from an off one by more than color.
 */
export async function holdsOnSwitchContrast(onSwitch: Element, where: string): Promise<void> {
  // The track fades to its on color over `duration-fast`: it is read once it has settled.
  await waitUntil(
    () => getComputedStyle(onSwitch).backgroundColor === resolved("primary"),
    `${where}: the on track settles to primary`,
  );
  const thumb = onSwitch.querySelector(".nui-switch__thumb");
  expectTrue(thumb !== null, `${where}: the switch has its knob`);
  if (thumb === null) return;
  const knob = getComputedStyle(thumb).backgroundColor;
  const track = getComputedStyle(onSwitch).backgroundColor;
  expectTrue(ratio(knob, track) >= 3, `${where}: the on knob ${knob} against its track ${track}`);
}

/**
 * Checks the screen draws with More contrast: the mark, the ratios, and parts that wear it.
 * `text` is a word the screen shows.
 */
export async function holdsMoreContrast(page: Document, text: string): Promise<void> {
  await animationFrames(2);
  // The mark first, then the ratios of the tokens as the page resolves them against its grounds,
  // then that the screen's own parts wear the stronger edge and text.
  expectTrue(
    page.documentElement.hasAttribute("data-more-contrast"),
    "the root is marked while the setting is on",
  );
  expectTrue(page.body.textContent?.includes(text) === true, `the screen shows "${text}"`);
  const grounds = GROUNDS.map(resolved);
  const least = (token: string) =>
    Math.min(...grounds.map((ground) => ratio(resolved(token), ground)));
  expectTrue(
    least("muted-foreground") >= 6.5,
    `secondary text 6.5:1, read ${least("muted-foreground")}`,
  );
  expectTrue(
    least("subtle-foreground") >= 6.5,
    `subtle text 6.5:1, read ${least("subtle-foreground")}`,
  );
  expectTrue(least("border") >= 3.2, `borders 3.2:1, read ${least("border")}`);
  expectTrue(least("input") >= 3.2, `field borders 3.2:1, read ${least("input")}`);
  expectTrue(least("ring") >= 4.4, `focus ring 4.4:1, read ${least("ring")}`);
  const edge = resolved("border-more");
  const muted = resolved("muted-foreground-more");
  expectTrue(
    someElement(
      page,
      (style) => parseFloat(style.borderTopWidth) > 0 && style.borderTopColor === edge,
    ),
    "some edge on the screen wears the stronger border",
  );
  expectTrue(
    someElement(page, (style) => style.color === muted),
    "some text on the screen wears the stronger secondary color",
  );
}

/**
 * The kit's switch, slider and step dots under More contrast, read from their computed colors in
 * the theme the story is drawn in (review of #2964): the off switch keeps its knob and its track
 * 3:1 apart and the on track 3:1 from the off track; the slider's rest is `border-more`, 3:1 from
 * its fill; a step dot not yet done is a hollow ring in `border-more` that holds 3:1 on its
 * ground, beside the done dot filled in the secondary text.
 */
export async function holdsPartsContrast(page: Document): Promise<void> {
  await animationFrames(2);
  // The mark, then each part in turn: the switch (once its track has settled), the slider and the
  // step dots, each read from what the page computed.
  expectTrue(
    page.documentElement.hasAttribute("data-more-contrast"),
    "the root is marked while the setting is on",
  );
  const off = page.querySelector('.nui-switch[data-state="unchecked"]');
  expectTrue(off !== null, "an off switch is drawn");
  if (off !== null) {
    await waitUntil(
      () => getComputedStyle(off).backgroundColor === resolved("border-more"),
      "the off track settles to border-more",
    );
    await holdsSwitchContrast(off, "the off switch");
  }
  const slider = page.querySelector(".nui-slider");
  expectTrue(slider !== null, "a slider is drawn");
  if (slider !== null) {
    // The slider's rest is the custom property the kit's track gradient reads: computed, it is the
    // substituted color text of `--border-more`, not the var() written in the rule.
    const rest = getComputedStyle(slider).getPropertyValue("--nui-slider-rest").trim();
    const wanted = getComputedStyle(page.documentElement).getPropertyValue("--border-more").trim();
    expectTrue(rest !== "" && rest === wanted, `the slider's rest is border-more, read ${rest}`);
    expectTrue(
      ratio(resolved("primary"), resolved("border-more")) >= 3,
      "the slider's fill against its rest holds 3:1",
    );
  }
  const dots = [...page.querySelectorAll(".nui-step-dots__dot")];
  const pending = dots.find((dot) => dot.getAttribute("data-state") === "upcoming") ?? null;
  const done = dots.find((dot) => dot.getAttribute("data-state") === "done") ?? null;
  expectTrue(pending !== null && done !== null, "the step dots draw a done and a pending dot");
  if (pending === null || done === null) return;
  const ring = getComputedStyle(pending).boxShadow;
  const edge = resolved("border-more");
  expectTrue(ring.includes(edge), `the pending dot is a ring in border-more: ${ring}`);
  // The dot's fill eases to the stepped color, so it is read once it has settled.
  await waitUntil(
    () => getComputedStyle(done).backgroundColor === resolved("muted-foreground"),
    "the done dot is filled in the secondary text",
  );
  expectTrue(ratio(edge, resolved("card")) >= 3.2, "the ring holds 3.2:1 on the card");
}

/**
 * A part under keyboard focus with More contrast on (#2964): the page's focus ring takes the stepped
 * `ring-more` color, drawn in the part's box shadow, and holds 4.4:1 on the card it sits on. The
 * kit's switch and slider define no pressed rule (kitPressed.ts), so rest and focus are the states
 * there are to read.
 *
 * @param page The document the story draws in.
 * @param selector The part's control, `.nui-switch` or `.nui-slider`.
 * @param where Words for a failure message.
 */
export async function holdsFocusedPartContrast(
  page: Document,
  selector: string,
  where: string,
): Promise<void> {
  await animationFrames(2);
  expectTrue(
    page.documentElement.hasAttribute("data-more-contrast"),
    "the root is marked while the setting is on",
  );
  const control = page.querySelector<HTMLElement>(selector);
  expectTrue(control !== null, `${where} is drawn`);
  if (control === null) return;
  control.focus({ focusVisible: true });
  expectTrue(control.matches(":focus-visible"), `${where} takes the keyboard focus`);
  const ring = resolved("ring");
  // The switch draws the ring in its box shadow; the slider rings its knob through the custom
  // property its thumb's shadow reads, which holds the substituted color text of `--ring`.
  const ringText = getComputedStyle(page.documentElement).getPropertyValue("--ring").trim();
  await waitUntil(
    () =>
      getComputedStyle(control).boxShadow.includes(ring) ||
      getComputedStyle(control).getPropertyValue("--nui-slider-edge").includes(ringText),
    `${where} draws its focus ring in ring-more`,
  );
  expectTrue(ratio(ring, resolved("card")) >= 4.4, `${where}: the ring holds 4.4:1 on the card`);
}

/**
 * Each part the kit marks disabled only with the subtle text, which More contrast steps to the
 * secondary text (#3071): a disabled one is dimmed to `opacity-disabled` and its enabled twin is
 * not, so a disabled part is never told from an enabled one by color alone.
 */
const DISABLED_PART_PAIRS: readonly {
  readonly where: string;
  readonly disabled: string;
  readonly enabled: string;
}[] = [
  {
    where: "a checkbox's label",
    disabled: ".nui-checkbox__label[data-disabled]",
    enabled: ".nui-checkbox__label:not([data-disabled])",
  },
  {
    where: "a radio's label",
    disabled: ".nui-radio-group__label[data-disabled]",
    enabled: ".nui-radio-group__label:not([data-disabled])",
  },
  {
    where: "a slider's captions",
    disabled: ".nui-slider-field__captions[data-disabled]",
    enabled: ".nui-slider-field__captions:not([data-disabled])",
  },
  {
    where: "a tool flyout's tile",
    disabled: ".nui-tool-flyout__tile:disabled",
    enabled: ".nui-tool-flyout__tile:not(:disabled)",
  },
  {
    where: "a tool flyout's row",
    disabled: ".nui-tool-flyout__row:disabled",
    enabled: ".nui-tool-flyout__row:not(:disabled)",
  },
  {
    where: "a context toolbar's step",
    disabled: ".nui-context-toolbar__step:disabled",
    enabled: ".nui-context-toolbar__step:not(:disabled)",
  },
];

/**
 * Reads the computed opacity of a disabled part and of an enabled one for each listed part, in the
 * theme the story is drawn in: the disabled one is `opacity-disabled` and the enabled one is 1.
 */
export async function dimsDisabledParts(page: Document): Promise<void> {
  await animationFrames(2);
  expectTrue(
    page.documentElement.hasAttribute("data-more-contrast"),
    "the root is marked while the setting is on",
  );
  const dimmed = Number(
    getComputedStyle(page.documentElement).getPropertyValue("--opacity-disabled").trim(),
  );
  expectTrue(dimmed > 0 && dimmed < 1, `opacity-disabled is a fraction, read ${dimmed}`);
  for (const { where, disabled, enabled } of DISABLED_PART_PAIRS) {
    const off = page.querySelector(disabled);
    const on = page.querySelector(enabled);
    expectTrue(off !== null && on !== null, `${where}: a disabled and an enabled part are drawn`);
    if (off === null || on === null) continue;
    await waitUntil(
      () => Math.abs(Number(getComputedStyle(off).opacity) - dimmed) < 0.001,
      `${where}: the disabled part is dimmed to opacity-disabled`,
    );
    expectTrue(Number(getComputedStyle(on).opacity) === 1, `${where}: the enabled part is whole`);
  }
}

/**
 * A checkbox beside a label takes a press 24 px tall (`hit-target-min`, WCAG 2.5.8) though its box
 * is drawn 18: the page answers the box at both ends of a 24 px line through its center (#3071).
 */
export async function labeledCheckboxReachesTarget(page: Document): Promise<void> {
  await animationFrames(2);
  const box = page.querySelector(".nui-checkbox[data-labeled] .nui-checkbox__box");
  expectTrue(box !== null, "a labeled checkbox is drawn");
  if (box === null) return;
  const least = Number.parseFloat(
    getComputedStyle(page.documentElement).getPropertyValue("--hit-target-min"),
  );
  expectTrue(least === 24, `hit-target-min is 24, read ${least}`);
  const rectangle = box.getBoundingClientRect();
  const centerX = rectangle.left + rectangle.width / 2;
  const centerY = rectangle.top + rectangle.height / 2;
  for (const offset of [-(least / 2 - 0.5), least / 2 - 0.5]) {
    const hit = page.elementFromPoint(centerX, centerY + offset);
    expectTrue(
      hit !== null && (hit === box || box.contains(hit)),
      `the box answers a press ${offset} px from its center`,
    );
  }
}

/**
 * The style popover slider's step dots under More contrast, read from their computed colors in the
 * theme the story is drawn in (#3291): each slider row's dots are cut by a mask from a gradient of
 * two colors, the fill `primary` up to the knob and `border-more` after it, never the unstepped
 * `border-strong`, and the rest color holds 3:1 on the card the popover sits on (WCAG 1.4.11).
 */
export async function holdsPopoverStepDotsContrast(page: Document): Promise<void> {
  await animationFrames(2);
  expectTrue(
    page.documentElement.hasAttribute("data-more-contrast"),
    "the root is marked while the setting is on",
  );
  const rows = [...page.querySelectorAll(".nui-style-popover__slider-row .nui-slider-field__body")];
  expectTrue(rows.length === 2, `the popover draws its two stepped sliders, found ${rows.length}`);
  const rest = resolved("border-more");
  const fill = resolved("primary");
  expectTrue(ratio(rest, resolved("card")) >= 3, "the dots' rest holds 3:1 on the card");
  for (const row of rows) {
    // The dots are the row's ::before; its gradient is what the page computed, not the rule's var().
    await waitUntil(
      () => getComputedStyle(row, "::before").backgroundImage.includes(rest),
      "the step dots rest in border-more",
    );
    const dots = getComputedStyle(row, "::before").backgroundImage;
    expectTrue(dots.includes(fill), `the reached dots keep the fill: ${dots}`);
    expectTrue(
      resolved("border-strong") === rest || !dots.includes(resolved("border-strong")),
      `the dots do not rest in the unstepped border-strong: ${dots}`,
    );
  }
}
