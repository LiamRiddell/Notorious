/// <reference lib="dom" />
/**
 * @module
 * Checks of the style popover's layout as drawn, shared by its own stories and the toolbar plays
 * that open it: each Thickness preset at least the hit target, side by side and inside the
 * popover, its pressed background drawn (#1317); and the colors scroller holding two full rows
 * with the checked swatch and the reach of its focus ring inside it (#1320).
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";

/**
 * A length token of the page's root, in pixels.
 */
function rootLength(name: string): number {
  const value = Number.parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue(name),
  );
  expectTrue(Number.isFinite(value), `the ${name} token`);
  return value;
}

/**
 * How far a focus ring reaches past its control: the ring's gap and then its width.
 */
export function ringReach(): number {
  return rootLength("--focus-ring-gap") + rootLength("--focus-ring-width");
}

/**
 * A rectangle as words, for a failure's message.
 */
function boxWords(box: DOMRect): string {
  return `${box.left.toFixed(1)},${box.top.toFixed(1)} ${box.width.toFixed(1)} by ${
    box.height.toFixed(1)
  }`;
}

/**
 * The four Thickness presets under `root`: each at least the hit target both ways, each right of
 * the one before with no overlap, all inside the popover, and the pressed one's background drawn
 * (#1317).
 */
export function expectPresetsUsable(root: ParentNode): void {
  const presets = [...root.querySelectorAll<HTMLElement>("[data-thickness]")];
  expectEqual(presets.length, 4, "the four thickness presets");
  const least = rootLength("--hit-target-min");
  const popover = expectDefined(
    presets[0]?.closest<HTMLElement>("[data-color-popover]") ?? undefined,
    "the popover around the presets",
  ).getBoundingClientRect();
  let previous: DOMRect | null = null;
  for (const preset of presets) {
    const box = preset.getBoundingClientRect();
    const name = `preset ${preset.textContent ?? ""} at ${boxWords(box)}`;
    expectTrue(box.width >= least - 0.5 && box.height >= least - 0.5, `${name}: ${least} square`);
    expectTrue(previous === null || box.left >= previous.right - 0.5, `${name}: past the last`);
    expectTrue(
      box.left >= popover.left - 0.5 && box.right <= popover.right + 0.5,
      `${name}: inside the popover at ${boxWords(popover)}`,
    );
    previous = box;
  }
  const pressed = presets.find((preset) => preset.getAttribute("aria-pressed") === "true");
  if (pressed === undefined) return;
  const ground = getComputedStyle(pressed).backgroundColor;
  expectTrue(ground !== "rgba(0, 0, 0, 0)" && ground !== "transparent", "the pressed background");
}

/**
 * The colors scroller under `root`: at least two full rows tall when it holds more than one row,
 * and the checked swatch (or, with none checked, the one the keyboard lands on) with the reach of
 * its ring inside the scroller's visible box (#1320).
 */
export function expectCheckedSwatchInView(root: ParentNode): void {
  const scroller = expectDefined(
    root.querySelector<HTMLElement>("[data-popup-scroll]") ?? undefined,
    "the colors scroller",
  );
  const swatches = [...scroller.querySelectorAll<HTMLElement>("[data-swatch]")];
  const first = swatches[0]?.getBoundingClientRect();
  const fifth = swatches[4]?.getBoundingClientRect();
  if (first !== undefined && fifth !== undefined) {
    const rows = fifth.bottom - first.top;
    expectTrue(
      scroller.clientHeight >= rows - 0.5,
      `two full rows (${rows.toFixed(1)}) in the scroller's ${scroller.clientHeight}`,
    );
  }
  // The color now, or where the keyboard lands when the color now is none of the grid's.
  const checked = expectDefined(
    scroller.querySelector<HTMLElement>('[data-swatch][data-state="on"]') ??
      scroller.querySelector<HTMLElement>('[data-swatch][tabindex="0"]') ?? undefined,
    "the checked swatch, or the keyboard's",
  );
  const outer = scroller.getBoundingClientRect();
  const top = outer.top + scroller.clientTop;
  const left = outer.left + scroller.clientLeft;
  const swatch = checked.getBoundingClientRect();
  const reach = ringReach();
  const inside = swatch.top - reach >= top - 0.5 &&
    swatch.bottom + reach <= top + scroller.clientHeight + 0.5 &&
    swatch.left - reach >= left - 0.5 &&
    swatch.right + reach <= left + scroller.clientWidth + 0.5;
  expectTrue(
    inside,
    `the checked swatch's ring (${boxWords(swatch)} and ${reach} around) inside the scroller ` +
      `(${left.toFixed(1)},${top.toFixed(1)} ${scroller.clientWidth} by ${scroller.clientHeight})`,
  );
}
