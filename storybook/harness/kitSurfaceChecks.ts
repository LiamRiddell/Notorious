/// <reference lib="dom" />
/**
 * @module
 * Checks that a piece of chrome draws its shadow, corners and type from the kit's tokens in the
 * theme the story runs in (#1180). Each check draws a probe that takes the token directly
 * (`box-shadow: var(--shadow-float)`) beside the element and compares what the browser
 * computed for both, so the check holds in light and dark and fails on Tailwind's fixed black
 * shadow, its own radii or its text sizes.
 */
import { expectEqual, expectTrue } from "./assertions.ts";

/**
 * What the browser computes for one property when it is set to `value`, read from a probe
 * placed inside `beside` so it takes the same theme.
 */
function computedFor(beside: Element, property: string, value: string): string {
  const probe = document.createElement("div");
  probe.style.setProperty(property, value);
  probe.style.position = "absolute";
  probe.style.visibility = "hidden";
  (beside.parentElement ?? document.body).append(probe);
  try {
    return getComputedStyle(probe).getPropertyValue(property);
  } finally {
    probe.remove();
  }
}

/**
 * A computed box shadow without the empty layers Tailwind puts before its own (the ring and
 * inset slots, each `rgba(0, 0, 0, 0) 0px 0px 0px 0px` when unused), so only what is drawn is
 * compared.
 */
export function drawnShadow(shadow: string): string {
  const layers: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i <= shadow.length; i++) {
    const character = shadow[i];
    if (character === "(") depth++;
    else if (character === ")") depth--;
    else if ((character === "," && depth === 0) || i === shadow.length) {
      layers.push(shadow.slice(start, i).trim());
      start = i + 1;
    }
  }
  const empty = /^rgba\(0, 0, 0, 0\) 0px 0px 0px 0px$|^0px 0px 0px 0px rgba\(0, 0, 0, 0\)$/;
  return layers.filter((layer) => layer !== "" && !empty.test(layer)).join(", ");
}

/**
 * Checks that an element's shadow is the kit's shadow token `token` (such as `--shadow-float`),
 * and that the token is set in this theme.
 */
export function expectKitShadow(element: Element, token: string, what: string): void {
  const expected = drawnShadow(computedFor(element, "box-shadow", `var(${token})`));
  expectTrue(expected !== "" && expected !== "none", `${token} is set in this theme`);
  expectEqual(
    drawnShadow(getComputedStyle(element).boxShadow),
    expected,
    `${what} takes ${token}`,
  );
}

/**
 * Checks that an element's corners are the kit's radius token `token` (such as `--radius-xl`).
 */
export function expectKitRadius(
  element: Element,
  token: string,
  what: string,
): void {
  const expected = computedFor(
    element,
    "border-top-left-radius",
    `var(${token})`,
  );
  expectTrue(expected !== "" && expected !== "0px", `${token} is set`);
  expectEqual(
    getComputedStyle(element).borderTopLeftRadius,
    expected,
    `${what} takes ${token}`,
  );
}

/**
 * Checks that an element's type is the kit's type style `style` (such as `text-mono`): its
 * size, line height and family, read from the kit's own variables.
 */
export function expectKitType(
  element: Element,
  style: string,
  what: string,
): void {
  const shown = getComputedStyle(element);
  const size = computedFor(element, "font-size", `var(--${style}-size)`);
  const line = computedFor(element, "line-height", `var(--${style}-line)`);
  expectEqual(shown.fontSize, size, `${what} is ${style}'s size`);
  expectEqual(shown.lineHeight, line, `${what} is ${style}'s line`);
  const family = style.startsWith("text-mono") ? "--font-mono" : "--font-sans";
  expectEqual(
    shown.fontFamily,
    computedFor(element, "font-family", `var(${family})`),
    `${what} is set in ${family}`,
  );
}

/**
 * Checks that an element's text fits inside its own box, so a count is not drawn past the badge
 * that holds it (#1189). Half a pixel is allowed for rounding.
 */
export function expectTextFits(element: Element, what: string): void {
  expectTrue(
    element.scrollWidth <= element.clientWidth + 0.5 &&
      element.scrollHeight <= element.clientHeight + 0.5,
    `${what}'s text fits inside it (${element.scrollWidth} by ${element.scrollHeight} in ` +
      `${element.clientWidth} by ${element.clientHeight})`,
  );
}

/**
 * Checks that `inner` (a chip's letter or count) is drawn inside `outer` (the chip), for a holder
 * whose other parts, such as a pointing triangle, reach past it on purpose (#1189). Half a pixel
 * is allowed for rounding.
 */
export function expectDrawnWithin(inner: Element, outer: Element, what: string): void {
  const text = inner.getBoundingClientRect();
  const box = outer.getBoundingClientRect();
  const across = text.left >= box.left - 0.5 && text.right <= box.right + 0.5;
  const down = text.top >= box.top - 0.5 && text.bottom <= box.bottom + 0.5;
  expectTrue(
    across && down,
    `${what} is drawn inside its holder (${text.width} by ${text.height} in ` +
      `${box.width} by ${box.height})`,
  );
}
