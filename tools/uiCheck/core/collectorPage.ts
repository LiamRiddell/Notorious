/// <reference lib="dom" />
/**
 * @module
 * The collector's walk over the page and the script that carries it there. `collectPage` walks
 * the body in document order, skipping what is not drawn, reads each drawn element with
 * `readElement` and resolves the page's tokens in its theme with `resolveTokens`.
 * `collectorScript` joins the source of every collector function into one script for the page,
 * so the walk runs in the page and only the snapshot comes back.
 */
import {
  type CollectOptions,
  coverageOfElement,
  drawnLookOfElement,
  hasTooltipOfElement,
  hitSizeOfElement,
  holdsMenuLook,
  INTERACTIVE_SELECTOR,
  isInertElement,
  isInvisibleHitArea,
  isMeasured,
  isUntouchedPart,
  isVisuallyHiddenElement,
  keepsItsLookElement,
  labeledBox,
  mostlyCut,
  nameOfElement,
  ownTextOfElement,
  pathOfElement,
  roleOfElement,
  settleAnimations,
  shownBoxOfElement,
  textBoxOfElement,
  topModalOfPage,
  transientLayerOfElement,
  unreachableOfElement,
} from "./collector.ts";

export type { CollectOptions };

/**
 * A plain copy of a DOM rectangle.
 */
export function plainBox(box: DOMRect): { x: number; y: number; w: number; h: number } {
  return { x: box.x, y: box.y, w: box.width, h: box.height };
}

/**
 * Reads one drawn element into its snapshot record.
 */
export function readElement(
  element: HTMLElement,
  index: number,
  parent: number,
  context: { options: CollectOptions; modal: Element | null; interactive: string },
): Record<string, unknown> {
  const computed = getComputedStyle(element);
  const style: Record<string, string> = {};
  for (const property of context.options.styleProperties) {
    const kebab = property.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
    // A vendor prefixed property's camelCase name drops its leading dash (`webkitLineClamp`).
    style[property] = String(
      computed.getPropertyValue(kebab.startsWith("webkit-") ? `-${kebab}` : kebab),
    );
  }
  const trusted = isUntouchedPart(element, context.options.trustedSelectors);
  const box = element.getBoundingClientRect();
  const textBox = textBoxOfElement(element);
  const interactive = element.matches(context.interactive);
  const inert = isInertElement(element, context.modal);
  const ownText = ownTextOfElement(element);
  const probe = (interactive || ownText !== "") && !inert;
  const shown = probe ? shownBoxOfElement(element, textBox ?? box) : null;
  const coverage = shown !== null ? coverageOfElement(element, shown) : { share: 0, by: "" };
  const unreachable = probe && unreachableOfElement(element);
  const nativeDisabled = element.matches(":disabled");
  const hit = interactive && !inert
    ? hitSizeOfElement(element, context.options.minimumTarget)
    : { w: box.width, h: box.height };
  // A busy control (`aria-busy`) is working, not unavailable: it shows its own loading look.
  const ariaDisabled = element.getAttribute("aria-disabled") === "true" &&
    element.getAttribute("aria-busy") !== "true";
  return {
    index,
    parent,
    path: pathOfElement(element).slice(0, 2_000),
    tag: element.tagName.toLowerCase(),
    role: roleOfElement(element),
    name: interactive ? nameOfElement(element).slice(0, 400) : "",
    ownText,
    interactive,
    focusable: element.tabIndex >= 0 && !nativeDisabled,
    disabled: nativeDisabled ? "native" : ariaDisabled ? "aria" : "none",
    hasTooltip: hasTooltipOfElement(element, context.options.tooltipAttributes),
    inert,
    ignored: context.options.ignoreWithin.some((one) => element.closest(one) !== null),
    transient: transientLayerOfElement(element) !== null,
    trusted,
    selected: keepsItsLookElement(element),
    hitWidth: hit.w,
    hitHeight: hit.h,
    rect: plainBox(box),
    textRect: textBox === null ? null : plainBox(textBox),
    clientWidth: element.clientWidth,
    clientHeight: element.clientHeight,
    scrollWidth: element.scrollWidth,
    scrollHeight: element.scrollHeight,
    coveredShare: coverage.share,
    unreachable,
    coveredBy: coverage.by.slice(0, 400),
    style,
    drawn: drawnLookOfElement(element),
  };
}

/**
 * Resolves every custom property of the page's style sheets that a token group's pattern names,
 * through that group's CSS property on a probe, so a token reads the value it takes in the
 * page's theme (`--space-3` reads `12px`, `--card` reads `rgb(255, 255, 255)`).
 */
export function resolveTokens(options: CollectOptions): Record<string, unknown> {
  const names = new Set<string>();
  const walk = (rules: CSSRuleList) => {
    for (const rule of rules) {
      if (rule instanceof CSSStyleRule) {
        for (const property of rule.style) if (property.startsWith("--")) names.add(property);
      }
      if ("cssRules" in rule && rule.cssRules instanceof CSSRuleList) walk(rule.cssRules);
    }
  };
  for (const sheet of document.styleSheets) {
    // A sheet from another origin refuses to list its rules; its tokens are not ours to read.
    const rules = (() => {
      try {
        return sheet.cssRules;
      } catch (error) {
        if (error instanceof DOMException) return null;
        throw error;
      }
    })();
    if (rules !== null) walk(rules);
  }
  const probe = document.createElement("div");
  probe.style.position = "absolute";
  probe.style.visibility = "hidden";
  document.body.append(probe);
  const groups: Record<string, { name: string; value: string }[]> = {};
  for (const group of options.tokenGroups) {
    const pattern = new RegExp(group.pattern);
    const found: { name: string; value: string }[] = [];
    for (const name of [...names].filter((candidate) => pattern.test(candidate)).sort()) {
      probe.style.setProperty(group.property, `var(${name})`);
      found.push({ name, value: getComputedStyle(probe).getPropertyValue(group.property) });
      probe.style.removeProperty(group.property);
    }
    groups[group.group] = found;
  }
  probe.remove();
  return groups;
}

/**
 * Walks the page and answers its snapshot.
 */
export function collectPage(
  options: CollectOptions,
  interactiveSelector: string,
): Record<string, unknown> {
  settleAnimations();
  const modal = topModalOfPage();
  const context = { options, modal, interactive: interactiveSelector };
  const elements: Record<string, unknown>[] = [];
  const indexes = new Map<Element, number>();
  const skipped = new Set(["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT", "LINK", "META"]);
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT, {
    acceptNode(node) {
      if (!(node instanceof HTMLElement) || skipped.has(node.tagName)) {
        // An SVG is read as one element; its drawing's parts are not.
        return node instanceof SVGSVGElement ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      }
      if (getComputedStyle(node).display === "none" || isVisuallyHiddenElement(node)) {
        return NodeFilter.FILTER_REJECT;
      }
      const box = node.getBoundingClientRect();
      return box.width >= 1 && box.height >= 1 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (elements.length >= options.maxElements) break;
    if (!(node instanceof HTMLElement)) continue;
    let parent = -1;
    for (let up = node.parentElement; up !== null; up = up.parentElement) {
      const found = indexes.get(up);
      if (found !== undefined) {
        parent = found;
        break;
      }
    }
    indexes.set(node, elements.length);
    elements.push(readElement(node, elements.length, parent, context));
  }
  const root = document.scrollingElement ?? document.documentElement;
  return {
    url: location.href,
    viewport: { w: innerWidth, h: innerHeight },
    documentSize: { w: root.scrollWidth, h: root.scrollHeight },
    direction: getComputedStyle(document.documentElement).direction,
    elements,
    tokens: resolveTokens(options),
  };
}

/**
 * The script that collects a snapshot in the page: every collector function's source, then a
 * call to `collectPage` with `options`. Each function is sent as its own declaration, so they
 * find each other by name in the page.
 */
export function collectorScript(options: CollectOptions): string {
  const functions = [
    settleAnimations,
    pathOfElement,
    roleOfElement,
    nameOfElement,
    ownTextOfElement,
    drawnLookOfElement,
    textBoxOfElement,
    shownBoxOfElement,
    isVisuallyHiddenElement,
    isInertElement,
    topModalOfPage,
    hasTooltipOfElement,
    isMeasured,
    labeledBox,
    hitSizeOfElement,
    isUntouchedPart,
    isInvisibleHitArea,
    transientLayerOfElement,
    coverageOfElement,
    unreachableOfElement,
    mostlyCut,
    holdsMenuLook,
    keepsItsLookElement,
    plainBox,
    readElement,
    resolveTokens,
    collectPage,
  ];
  // Every function above goes to the page as its source, then the page runs collectPage.
  return [
    "(() => {",
    ...functions.map((declared) => declared.toString()),
    `return collectPage(${JSON.stringify(options)}, ${JSON.stringify(INTERACTIVE_SELECTOR)});`,
    "})()",
  ].join("\n");
}
