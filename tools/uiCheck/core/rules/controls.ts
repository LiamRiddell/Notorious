/**
 * @module
 * What every control needs to be operable (taxonomy classes TGT, A11 and STA, pitfalls P3, P16
 * and P18):
 *
 * - `target-size`: a control smaller than the least target on either side, unless (as WCAG 2.5.8
 *   allows, when the configuration does) nothing else is within that distance of its center; a
 *   link inside running text is exempt;
 * - `no-name`: a control with no accessible name;
 * - `disabled-without-reason`: a disabled control with no tooltip or description that says why;
 * - `native-disabled`: a control disabled with the native attribute, which takes it out of the
 *   keyboard order (off by default; a design system that wants `aria-disabled` turns it on);
 * - `disabled-looks-enabled`: a control that cannot be used but is drawn exactly like one of the
 *   same role that can (`aria-disabled` set with no dimming).
 */
import { type BoxRect, centerDistance } from "../geometry.ts";
import type { ElementRecord, PageSnapshot } from "../snapshot.ts";
import { styleOf } from "../snapshot.ts";
import { type Finding, type FindingPlace, labelOf } from "../findings.ts";
import type { CheckConfiguration } from "../config.ts";
import { checkedElements, isVisible, reportFor, rounded, type SnapshotRule } from "./rule.ts";

/**
 * The distance from a point to the nearest point of a box; zero inside it.
 */
function distanceToBox(x: number, y: number, box: BoxRect): number {
  const dx = Math.max(box.x - x, 0, x - (box.x + box.w));
  const dy = Math.max(box.y - y, 0, y - (box.y + box.h));
  return Math.hypot(dx, dy);
}

/**
 * Whether an undersized control has the room WCAG 2.5.8's spacing exception asks: a circle of the
 * least target's diameter around its center meets no other control or such a circle.
 */
function hasSpacing(
  control: ElementRecord,
  others: readonly ElementRecord[],
  least: number,
): boolean {
  const x = control.rect.x + control.rect.w / 2, y = control.rect.y + control.rect.h / 2;
  return others.every((other) => {
    if (other.index === control.index) return true;
    const small = other.rect.w < least || other.rect.h < least;
    return small
      ? centerDistance(control.rect, other.rect) >= least
      : distanceToBox(x, y, other.rect) >= least / 2;
  });
}

/**
 * Whether a link sits inside running text, which WCAG exempts from the target size.
 */
function isInlineLink(snapshot: PageSnapshot, control: ElementRecord): boolean {
  if (control.role !== "link") return false;
  const parent = snapshot.elements[control.parent];
  return styleOf(control, "display") === "inline" && parent !== undefined &&
    parent.ownText !== "";
}

/**
 * The operable controls of a snapshot: interactive, visible and not inert.
 */
function controlsOf(snapshot: PageSnapshot): ElementRecord[] {
  return checkedElements(snapshot).filter((element) =>
    element.interactive && isVisible(element) && styleOf(element, "pointerEvents") !== "none"
  );
}

/**
 * Controls under the least target size.
 */
function checkTargets(
  snapshot: PageSnapshot,
  place: FindingPlace,
  configuration: CheckConfiguration,
): Finding[] {
  const least = configuration.minimumTarget;
  const controls = controlsOf(snapshot);
  const spacingAllowed = configuration.rules["target-spacing-exception"] !== "off";
  return controls
    // The size a pointer can hit, which an invisible hit area may make larger than the box.
    .filter((control) => control.hitWidth < least - 0.5 || control.hitHeight < least - 0.5)
    .filter((control) => !isInlineLink(snapshot, control))
    .filter((control) => !spacingAllowed || !hasSpacing(control, controls, least))
    .map((control) =>
      reportFor(TARGET_SIZE, control, place, {
        message:
          `${labelOf(control)} is ${rounded(control.hitWidth)}x${rounded(control.hitHeight)}px, ` +
          `under the ${least}px target`,
        hint: `make the control at least ${least}px on both sides (the design system's control ` +
          "size tokens), with room between it and its neighbors",
      })
    );
}

/**
 * Controls with no accessible name.
 */
function checkNames(
  snapshot: PageSnapshot,
  place: FindingPlace,
): Finding[] {
  return controlsOf(snapshot)
    .filter((control) => control.name === "")
    .map((control) =>
      reportFor(NO_NAME, control, place, {
        message: `${labelOf(control)} has no accessible name`,
        hint: "give the control visible words, or an aria-label that matches its tooltip",
      })
    );
}

/**
 * Whether a control's name itself says why it cannot be used ("Nothing to undo", "Already at the
 * most zoom"), by one of the configuration's reason words as a whole word.
 */
export function namesReason(name: string, words: readonly string[]): boolean {
  const lower = name.toLowerCase();
  return lower.split(/[^\p{L}']+/u).some((part) => words.includes(part));
}

/**
 * Disabled controls that do not say why, and controls disabled the native way.
 */
function checkDisabled(
  snapshot: PageSnapshot,
  place: FindingPlace,
  configuration: CheckConfiguration,
): Finding[] {
  const findings: Finding[] = [];
  for (const control of checkedElements(snapshot)) {
    if (!control.interactive || control.disabled === "none") continue;
    if (control.disabled === "native") {
      findings.push(reportFor(NATIVE_DISABLED, control, place, {
        message: `${labelOf(control)} is disabled with the native attribute and leaves the ` +
          "keyboard order",
        hint: "use aria-disabled, keep it focusable, and say why in its tooltip",
      }));
    }
    if (!control.hasTooltip && !namesReason(control.name, configuration.reasonWords)) {
      findings.push(reportFor(DISABLED_WITHOUT_REASON, control, place, {
        message: `${labelOf(control)} is disabled and nothing says why`,
        hint: "say why in a tooltip or a line under the control",
      }));
    }
  }
  return findings;
}

/**
 * A control under the least target size.
 */
export const TARGET_SIZE: SnapshotRule = {
  id: "target-size",
  category: "target",
  severity: "error",
  description: "A control is smaller than the least target size on a side.",
  check: checkTargets,
};

/**
 * A control with no accessible name.
 */
export const NO_NAME: SnapshotRule = {
  id: "no-name",
  category: "accessibility",
  severity: "error",
  description: "A control has no accessible name.",
  check: checkNames,
};

/**
 * A disabled control that does not say why.
 */
export const DISABLED_WITHOUT_REASON: SnapshotRule = {
  id: "disabled-without-reason",
  category: "state",
  severity: "warning",
  description: "A disabled control has no tooltip or line saying why.",
  check: checkDisabled,
};

/**
 * A control disabled with the native attribute.
 */
export const NATIVE_DISABLED: SnapshotRule = {
  id: "native-disabled",
  category: "state",
  severity: "warning",
  description: "A control is disabled with the native attribute and leaves the keyboard order.",
  check: () => [],
};

/**
 * The look of a control that tells a person whether it can be used.
 */
export function lookOf(control: ElementRecord): string {
  return ["opacity", "color", "backgroundColor", "borderTopColor"]
    .map((property) => styleOf(control, property)).join("|");
}

/**
 * The look of what a control holds, by the control's index: the opacity and color of each direct
 * child, joined. The kit dims the icon inside a button rather than the button (the first drawn
 * child), so a disabled control whose children are dimmed does not look the same as an enabled one
 * (#3229). An icon (SVG) is no record of its own, so the collector hands its look over as the control's
 * `drawn` field, which `checkDisabledLooks` adds to the whole look.
 */
function childLooksOf(snapshot: PageSnapshot): Map<number, string> {
  const looks = new Map<number, string[]>();
  for (const element of snapshot.elements) {
    if (element.parent < 0 || !isVisible(element)) continue;
    const held = looks.get(element.parent) ?? [];
    held.push(`${styleOf(element, "opacity")}/${styleOf(element, "color")}`);
    looks.set(element.parent, held);
  }
  return new Map([...looks].map(([index, held]) => [index, held.join(",")]));
}

/**
 * Controls that cannot be used but look the same as an enabled control of the same role.
 */
function checkDisabledLooks(snapshot: PageSnapshot, place: FindingPlace): Finding[] {
  const controls = controlsOf(snapshot);
  const childLooks = childLooksOf(snapshot);
  const wholeLook = (control: ElementRecord) =>
    `${lookOf(control)}#${childLooks.get(control.index) ?? ""}#${control.drawn}`;
  // The looks an enabled control of each role has, with what it holds.
  const enabledLooks = new Map<string, Set<string>>();
  for (const control of controls) {
    if (control.disabled !== "none") continue;
    const looks = enabledLooks.get(control.role) ?? new Set<string>();
    looks.add(wholeLook(control));
    enabledLooks.set(control.role, looks);
  }
  // An unavailable control that is not dimmed and looks like an enabled one is the false cue.
  return controls
    .filter((control) =>
      control.disabled !== "none" && styleOf(control, "opacity") === "1" &&
      enabledLooks.get(control.role)?.has(wholeLook(control)) === true
    )
    .map((control) =>
      reportFor(DISABLED_LOOKS_ENABLED, control, place, {
        message: `${
          labelOf(control)
        } cannot be used but looks the same as an enabled ${control.role}`,
        hint: "draw it with the design system's disabled look (its unavailable state or the " +
          "disabled opacity token) while it keeps focus and says why",
      })
    );
}

/**
 * A control that cannot be used, drawn like one that can.
 */
export const DISABLED_LOOKS_ENABLED: SnapshotRule = {
  id: "disabled-looks-enabled",
  category: "state",
  severity: "error",
  description: "A control that cannot be used is drawn the same as an enabled one.",
  check: checkDisabledLooks,
};
