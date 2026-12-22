/**
 * @module
 * Checks a control's pressed state and its one disabled treatment as the page draws them (#1696,
 * design specification 2.1.7 and 2.1.12): held down (`data-key-press="true"`, the mark a held Enter
 * or Space leaves, #1808, which the `pressed:` variant and the kit amendments read beside `:active`), it takes its
 * ground's pressed fill and, for a button, a tool or a swatch, `scale-pressed`; disabled, its
 * opacity is `opacity-disabled` and its tooltip says why (`data-tip` and its note, #1698).
 */
import { expectTrue } from "./assertions.ts";

/**
 * The value `token` resolves to on the page, read from a probe painted in it.
 */
export function tokenValue(
  property: "background-color" | "color" | "opacity",
  token: string,
): string {
  const probe = document.createElement("span");
  probe.style.setProperty(property, `var(--${token})`);
  document.body.append(probe);
  const style = getComputedStyle(probe);
  const value = property === "opacity"
    ? style.opacity
    : property === "color"
    ? style.color
    : style.backgroundColor;
  probe.remove();
  return value;
}

/**
 * Waits up to two seconds, a frame at a time, for `done`, failing with `what` when it never holds.
 */
async function waitFor(done: () => boolean, what: string): Promise<void> {
  const until = performance.now() + 2_000;
  while (!done() && performance.now() < until) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
  expectTrue(done(), `${what}, within two seconds`);
}

/**
 * Holds `element` down and checks it takes `fill` and, when `scales`, `scale-pressed`; then lets
 * it go.
 */
export async function expectPressed(
  element: HTMLElement,
  fill: string,
  scales: boolean,
  what: string,
): Promise<void> {
  const want = tokenValue("background-color", fill);
  element.setAttribute("data-key-press", "true");
  try {
    await waitFor(
      () => getComputedStyle(element).backgroundColor === want,
      `${what} takes ${fill}`,
    );
    if (scales) {
      await waitFor(
        () => getComputedStyle(element).scale === "0.97",
        `${what} scales while pressed`,
      );
    }
  } finally {
    element.removeAttribute("data-key-press");
  }
}

/**
 * Checks `element` is drawn disabled in the one treatment, its tooltip giving `reason`.
 */
export function expectDisabled(element: HTMLElement, reason: string, what: string): void {
  expectTrue(
    getComputedStyle(element).opacity === tokenValue("opacity", "opacity-disabled"),
    `${what} is at opacity-disabled`,
  );
  // The one tooltip is `data-tip` with its note, never a native title (#1698); a control the kit
  // still draws with a title is read too.
  const words = [element.dataset["tip"], element.dataset["tipNote"], element.title].join(" ");
  expectTrue(words.includes(reason), `${what}'s tooltip says why: ${reason}`);
}
