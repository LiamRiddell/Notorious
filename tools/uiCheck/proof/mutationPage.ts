/// <reference lib="dom" />
/**
 * @module
 * The mutation operators: each injects one known defect, modeled on a real one from the
 * taxonomy, into a page that was drawn well, so the proof can show the rule for that defect fires
 * (and fires on nothing before it). Like the collector, these functions are sent to the page as
 * source text and reference only each other, `pathOfElement` and the page's globals. A seed picks
 * which eligible element is changed, so a run can be repeated exactly.
 */
import { pathOfElement } from "../core/collector.ts";

/**
 * The elements a person can see: drawn at least 8 pixels each way inside the window, visible, and
 * not inert.
 */
export function seenElements(): HTMLElement[] {
  return [...document.body.querySelectorAll<HTMLElement>("*")].filter((element) => {
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return box.width >= 8 && box.height >= 8 && box.right <= innerWidth &&
      box.bottom <= innerHeight &&
      box.left >= 0 && box.top >= 0 && style.visibility !== "hidden" && style.opacity !== "0" &&
      element.closest("[inert],[aria-hidden='true'],canvas,svg") === null &&
      !["SCRIPT", "STYLE", "CANVAS"].includes(element.tagName);
  });
}

/**
 * Whether an element holds text of its own.
 */
export function holdsText(element: Element): boolean {
  return [...element.childNodes].some((node) =>
    node.nodeType === 3 && (node.textContent ?? "").trim().length >= 3
  );
}

/**
 * The element at `seed` among `candidates`, or null when there are none.
 */
export function pickBySeed<Item>(candidates: readonly Item[], seed: number): Item | null {
  if (candidates.length === 0) return null;
  return candidates[Math.abs(Math.floor(seed)) % candidates.length] ?? null;
}

/**
 * The page's operable controls that are drawn at a usable size.
 */
export function seenControls(): HTMLElement[] {
  return seenElements().filter((element) =>
    element.matches("button, a[href], [role=button], [role=tab], [role=menuitem]") &&
    element.getBoundingClientRect().width >= 24
  );
}

/**
 * Adds a style sheet rule for one marked element and marks it.
 */
export function markWithRule(element: HTMLElement, rule: string): void {
  element.setAttribute("data-mutant", "");
  const style = document.createElement("style");
  style.textContent = rule;
  document.head.append(style);
}

/**
 * The token operators: they give one element a value off the kit's scales.
 */
export function tokenMutation(kind: string, seed: number): HTMLElement | null {
  const seen = seenElements();
  const texts = seen.filter((element) =>
    holdsText(element) && element.getBoundingClientRect().width >= 30
  );
  const pick = (list: HTMLElement[]) => pickBySeed(list, seed);
  const apply = (element: HTMLElement | null, change: (target: HTMLElement) => void) => {
    if (element !== null) change(element);
    return element;
  };
  switch (kind) {
    case "off-scale-padding":
      return apply(
        pick(seen.filter((element) => parseFloat(getComputedStyle(element).paddingLeft) >= 4)),
        (target) => {
          target.style.paddingLeft = `${parseFloat(getComputedStyle(target).paddingLeft) + 2}px`;
        },
      );
    // Colors, radii, shadows and layers off the token scale.
    case "off-token-color":
      return apply(
        pick(texts),
        (target) => target.style.setProperty("color", "#7a5c3e", "important"),
      );
    case "off-scale-radius":
      return apply(
        pick(
          seen.filter((element) => parseFloat(getComputedStyle(element).borderTopLeftRadius) >= 4),
        ),
        (target) => {
          target.style.borderRadius = "5px";
        },
      );
    case "framework-shadow":
      return apply(
        pick(seen.filter((element) => element.getBoundingClientRect().width >= 40)),
        (target) => {
          target.style.boxShadow =
            "0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -2px rgba(0, 0, 0, 0.1)";
        },
      );
    case "raw-layer":
      return apply(
        pick(seen.filter((element) => getComputedStyle(element).position !== "static")),
        (target) => {
          target.style.zIndex = "9999";
        },
      );
    case "low-contrast":
      return apply(
        pick(texts),
        (target) => target.style.setProperty("color", "rgba(128, 128, 128, 0.35)", "important"),
      );
  }
  return null;
}

/**
 * The fit operators: they narrow one text so its words no longer fit, and clip it, cut it with an
 * ellipsis and no tooltip, or let it spill.
 */
export function fitMutation(kind: string, seed: number): HTMLElement | null {
  const texts = seenElements().filter((element) =>
    holdsText(element) && element.getBoundingClientRect().width >= 30 &&
    !element.closest("button,[role=button]")
  );
  const pick = (list: HTMLElement[]) => pickBySeed(list, seed);
  const apply = (element: HTMLElement | null, change: (target: HTMLElement) => void) => {
    if (element !== null) change(element);
    return element;
  };
  const shrink = (target: HTMLElement) => {
    target.style.width = `${Math.max(12, target.getBoundingClientRect().width * 0.4)}px`;
    target.style.whiteSpace = "nowrap";
    target.style.display = "block";
  };
  switch (kind) {
    case "clip-text":
      return apply(pick(texts), (target) => {
        shrink(target);
        target.style.overflow = "hidden";
      });
    // A text cut on purpose, but with no tooltip to show the rest.
    case "ellipsis-without-tooltip":
      return apply(
        pick(texts.filter((element) => !element.closest("[title],[data-tip]"))),
        (target) => {
          shrink(target);
          target.style.overflow = "hidden";
          target.style.textOverflow = "ellipsis";
        },
      );
    case "spill-text":
      return apply(pick(texts), (target) => {
        shrink(target);
        target.style.overflow = "visible";
      });
  }
  return null;
}

/**
 * Pins a control's look at rest, so hovering or pressing it changes nothing.
 */
export function freezeHover(control: HTMLElement): HTMLElement {
  const rest = getComputedStyle(control);
  const frozen = [
    "background-color",
    "color",
    "border-color",
    "box-shadow",
    "opacity",
    "transform",
    "scale",
    "translate",
    "filter",
    "text-decoration-line",
  ]
    .map((property) => `${property}: ${rest.getPropertyValue(property)} !important;`).join(" ");
  markWithRule(
    control,
    `[data-mutant], [data-mutant] *, [data-mutant]::before, [data-mutant]::after { ${frozen} }`,
  );
  for (const child of control.querySelectorAll("*")) child.setAttribute("data-mutant-child", "");
  return control;
}

/**
 * The placement and control operators: they move, cover or shrink a control.
 */
export function controlMutation(kind: string, seed: number): HTMLElement | null {
  const control = pickBySeed(seenControls(), seed);
  if (control === null) return null;
  const box = control.getBoundingClientRect();
  switch (kind) {
    case "cover-control": {
      const cover = document.createElement("div");
      Object.assign(cover.style, {
        position: "fixed",
        left: `${box.left}px`,
        top: `${box.top}px`,
        width: `${box.width}px`,
        height: `${box.height}px`,
        background: "var(--card)",
        zIndex: "2147483000",
      });
      document.body.append(cover);
      return control;
    }
    // Size, place and name: each makes the control harder to reach or to know.
    case "small-target":
      control.style.setProperty("width", "18px", "important");
      control.style.setProperty("height", "18px", "important");
      control.style.setProperty("min-width", "0", "important");
      control.style.setProperty("min-height", "0", "important");
      control.style.setProperty("padding", "0", "important");
      control.style.setProperty("overflow", "hidden", "important");
      return control;
    case "push-outside-window":
      control.style.position = "fixed";
      control.style.left = `${innerWidth - box.width / 2}px`;
      control.style.top = `${box.top}px`;
      return control;
    case "remove-name":
      control.removeAttribute("aria-label");
      control.removeAttribute("aria-labelledby");
      control.removeAttribute("title");
      for (const node of [...control.querySelectorAll("*"), control]) {
        for (const child of [...node.childNodes]) if (child.nodeType === 3) child.textContent = "";
        node.removeAttribute("aria-label");
      }
      return control;
    // State: disabled the native way, no focus ring, and no hover change.
    case "native-disabled":
      control.setAttribute("disabled", "");
      control.removeAttribute("data-tip");
      control.removeAttribute("title");
      return control;
    case "remove-focus-ring":
      markWithRule(
        control,
        "[data-mutant], [data-mutant]:focus, [data-mutant]:focus-visible { outline: none !important; box-shadow: none !important; }",
      );
      return control;
    case "freeze-hover":
      return freezeHover(control);
  }
  return null;
}

/**
 * The layout operators: they break the alignment of a group or the mirroring of a row, or cut a
 * control with its parent.
 */
export function layoutMutation(kind: string, seed: number): HTMLElement | null {
  const seen = seenElements();
  if (kind === "nudge-aligned") {
    const texts = seen.filter(holdsText);
    const shared = texts.filter((element) =>
      texts.filter((other) =>
        Math.abs(other.getBoundingClientRect().left - element.getBoundingClientRect().left) < 0.5 &&
        Math.abs(other.getBoundingClientRect().top - element.getBoundingClientRect().top) < 160
      ).length >= 3
    );
    const target = pickBySeed(shared, seed);
    if (target !== null) target.style.transform = "translateX(2px)";
    return target;
  }
  if (kind === "uneven-gap") {
    const stacks = seen.filter((element) => {
      const children = [...element.children].filter((child) =>
        child instanceof HTMLElement && seen.includes(child)
      );
      return children.length >= 3 && getComputedStyle(element).display !== "grid" &&
        children.every((child, i) =>
          i === 0 ||
          child.getBoundingClientRect().top >=
            (children[i - 1]?.getBoundingClientRect().bottom ?? 0) - 0.5
        );
    });
    const stack = pickBySeed(stacks, seed);
    const middle = stack === null
      ? null
      : [...stack.children].filter((child) => child instanceof HTMLElement)[1];
    if (middle instanceof HTMLElement) {
      middle.style.marginTop = `${parseFloat(getComputedStyle(middle).marginTop) + 2}px`;
    }
    return middle instanceof HTMLElement ? middle : null;
  }
  if (kind === "clip-control") {
    const control = pickBySeed(seenControls(), seed);
    const parent = control?.parentElement ?? null;
    if (control === null || parent === null) return null;
    parent.style.overflow = "hidden";
    const holder = parent.getBoundingClientRect(), own = control.getBoundingClientRect();
    // Moved right until half of it is past its parent's right edge.
    control.style.position = "relative";
    control.style.left = `${holder.right - own.left - own.width / 2}px`;
    return control;
  }
  if (kind === "unmirror-row" && document.documentElement.dir === "rtl") {
    const rows = seen.filter((element) => {
      const style = getComputedStyle(element);
      return style.display.includes("flex") && style.flexDirection === "row" &&
        [...element.children].filter((child) =>
            child instanceof HTMLElement && seen.includes(child)
          ).length >= 2;
    });
    const row = pickBySeed(rows, seed);
    if (row !== null) row.style.flexDirection = "row-reverse";
    return row;
  }
  return null;
}

/**
 * Applies operator `kind` with `seed` and answers the changed element's path, or null when the
 * page has no element the operator can change.
 */
export function applyMutation(kind: string, seed: number): string | null {
  const changed = tokenMutation(kind, seed) ?? fitMutation(kind, seed) ??
    controlMutation(kind, seed) ??
    layoutMutation(kind, seed);
  return changed === null ? null : pathOfElement(changed);
}

/**
 * The script that applies one operator in the page.
 */
export function mutationScript(kind: string, seed: number): string {
  const functions = [
    pathOfElement,
    seenElements,
    holdsText,
    pickBySeed,
    seenControls,
    markWithRule,
    tokenMutation,
    fitMutation,
    freezeHover,
    controlMutation,
    layoutMutation,
    applyMutation,
  ];
  return [
    "(() => {",
    ...functions.map((declared) => declared.toString()),
    `return applyMutation(${JSON.stringify(kind)}, ${JSON.stringify(seed)});`,
    "})()",
  ].join("\n");
}
