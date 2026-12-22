/**
 * @module
 * The interaction probes (taxonomy classes STA and FOC, pitfalls P13, P16 and P21): the check
 * drives the page the way a person does and compares what each control looks like before and
 * after.
 *
 * - The focus walk presses Tab from the top of the page and, at each stop, compares the focused
 *   control's look with its look at rest (`focus-ring-missing`), measures how much of its ring a
 *   parent or the window cuts (`focus-ring-clipped`) and checks the stop can be seen at all
 *   (`focus-hidden`).
 * - The pointer walk moves over each control and presses it (releasing away from it, so nothing is
 *   activated) and compares the looks: no change on hover is `hover-state-missing`, and a press
 *   that looks like the hover is `pressed-state-missing`. A press that changes the page anyway
 *   (a menu that opens on pointer down) reloads it before the next control.
 */
import type { CheckPage } from "./browser.ts";
import { type Finding, type FindingPlace, labelOf } from "./findings.ts";
import { FREEZE_MOTION, probeScript, SIGNATURE_PROPERTIES } from "./probePage.ts";
import { type ElementRecord, type PageSnapshot } from "./snapshot.ts";
import { reportFor, rounded } from "./rules/rule.ts";
import { boolean, type Infer, nullable, number, object, read, text } from "./validation.ts";

/**
 * The roles whose controls are expected to answer hover and press.
 */
const POINTER_ROLES = new Set([
  "button",
  "link",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "tab",
  "option",
  "checkbox",
  "radio",
  "switch",
]);

const PIXELS = number({ min: -1_000_000, max: 1_000_000 });
const BOX = object({ x: PIXELS, y: PIXELS, w: PIXELS, h: PIXELS });
const FOCUS_READING = nullable(object({
  path: text({ max: 2_000 }),
  box: BOX,
  signature: text({ max: 20_000 }),
  reach: PIXELS,
  clipped: PIXELS,
  clipper: text({ max: 2_000 }),
  windowCut: PIXELS,
}));
const STATE_READING = nullable(object({
  signature: text({ max: 20_000 }),
  x: PIXELS,
  y: PIXELS,
  w: PIXELS,
  h: PIXELS,
}));
/**
 * One focus stop as the page read it.
 */
type FocusReading = NonNullable<Infer<typeof FOCUS_READING>>;
const PAGE_MARK = object({ count: number({ min: 0, max: 10_000_000 }), layered: boolean() });

/**
 * The probe rules, for the report and the documentation; the walks report under these ids.
 */
export const PROBE_RULES = Object.freeze(
  {
    focusMissing: { id: "focus-ring-missing", category: "focus", severity: "error" },
    focusClipped: { id: "focus-ring-clipped", category: "focus", severity: "error" },
    focusHidden: { id: "focus-hidden", category: "focus", severity: "error" },
    hoverMissing: { id: "hover-state-missing", category: "state", severity: "error" },
    pressedMissing: { id: "pressed-state-missing", category: "state", severity: "warning" },
  } as const,
);

/**
 * The look of the control at `path` now, with its box, or null when it is gone.
 */
async function stateAt(page: CheckPage, path: string) {
  const call = `stateSignatureAt(${JSON.stringify(path)}, ${JSON.stringify(SIGNATURE_PROPERTIES)})`;
  return read(STATE_READING, await page.evaluate(probeScript(call)), "state");
}

/**
 * The focus walk: up to `stops` presses of Tab, each stop judged against its look at rest.
 */
export async function walkFocus(
  page: CheckPage,
  snapshot: PageSnapshot,
  place: FindingPlace,
  stops: number,
): Promise<Finding[]> {
  const byPath = new Map(snapshot.elements.map((element) => [element.path, element]));
  // Blur first: a dialog that focuses its first control on arrival would otherwise give that
  // control's focused look as its look at rest.
  await page.evaluate(
    "(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)",
  );
  const rest = new Map<string, string>();
  for (const element of snapshot.elements.filter((candidate) => candidate.focusable)) {
    const state = await stateAt(page, element.path);
    if (state !== null) rest.set(element.path, state.signature);
  }
  const findings: Finding[] = [];
  const seen = new Set<string>();
  for (let stop = 0; stop < stops; stop++) {
    await page.pressKey("Tab");
    const call = `focusReading(${JSON.stringify(SIGNATURE_PROPERTIES)})`;
    const reading = read(FOCUS_READING, await page.evaluate(probeScript(call)), "focus");
    if (reading === null || seen.has(reading.path)) break;
    seen.add(reading.path);
    const element = byPath.get(reading.path);
    if (element === undefined || element.inert || element.ignored) continue;
    findings.push(...judgeFocusStop(reading, element, rest.get(reading.path), place));
  }
  return findings;
}

/**
 * The findings of one focus stop.
 */
function judgeFocusStop(
  reading: FocusReading,
  element: ElementRecord,
  restLook: string | undefined,
  place: FindingPlace,
): Finding[] {
  const label = labelOf(element);
  const findings: Finding[] = [];
  if (reading.box.w < 1 || reading.box.h < 1) {
    findings.push(reportFor(PROBE_RULES.focusHidden, element, place, {
      message: `focus lands on ${label}, which is not drawn`,
      hint: "take a part that is not shown out of the tab order, or show it while it holds focus",
    }));
    return findings;
  }
  if (restLook !== undefined && restLook === reading.signature) {
    findings.push(reportFor(PROBE_RULES.focusMissing, element, place, {
      message: `${label} looks the same focused as at rest`,
      hint: "use the design system's one focus ring on :focus-visible; never remove the outline " +
        "without drawing the ring",
    }));
  }
  // The ring is cut either by a parent that hides overflow or by the window edge.
  const cut = Math.max(reading.clipped, reading.windowCut);
  if (reading.reach > 0 && cut > 0.5) {
    findings.push(reportFor(PROBE_RULES.focusClipped, element, place, {
      message: `${label}'s focus ring is cut ${rounded(cut)}px by ` +
        `${reading.windowCut > reading.clipped ? "the window" : reading.clipper}`,
      hint: "give the control room for its ring (padding on the parent that hides overflow, or " +
        "no overflow: hidden around focusable parts)",
    }));
  }
  return findings;
}

/**
 * A mark of the page's shape, to tell whether a press changed it.
 */
async function pageMark(page: CheckPage) {
  const script =
    "({ count: document.querySelectorAll('*').length, layered: document.querySelector(" +
    '"[role=menu],[role=dialog],[role=listbox],dialog[open]") !== null })';
  return read(PAGE_MARK, await page.evaluate(script), "page mark");
}

/**
 * The controls the pointer walk visits: operable controls in a pointer role, in view, uncovered.
 */
export function pointerTargets(snapshot: PageSnapshot, most: number): ElementRecord[] {
  return snapshot.elements.filter((element) =>
    element.interactive && !element.inert && !element.ignored && element.disabled === "none" &&
    POINTER_ROLES.has(element.role) && element.coveredShare < 0.4 && !element.unreachable &&
    element.rect.w >= 1 && element.rect.h >= 1 && element.rect.x >= 0 && element.rect.y >= 0 &&
    element.rect.x + element.rect.w <= snapshot.viewport.w &&
    element.rect.y + element.rect.h <= snapshot.viewport.h &&
    element.style["visibility"] !== "hidden" && element.style["pointerEvents"] !== "none"
  ).slice(0, most);
}

/**
 * The pointer walk over up to `most` controls; `reopen` draws the page again after a press that
 * changed it.
 */
export async function walkPointer(
  page: CheckPage,
  snapshot: PageSnapshot,
  place: FindingPlace,
  options: { readonly most: number; readonly reopen: () => Promise<void> },
): Promise<Finding[]> {
  const findings: Finding[] = [];
  const before = await pageMark(page);
  for (const control of pointerTargets(snapshot, options.most)) {
    await page.pointerMove(0, 0);
    const rest = await stateAt(page, control.path);
    if (rest === null) continue;
    await page.pointerMove(rest.x + rest.w / 2, rest.y + rest.h / 2);
    const hover = await stateAt(page, control.path);
    await page.pointerDown();
    const pressed = await stateAt(page, control.path);
    await page.pointerMove(0, 0);
    await page.pointerUp();
    findings.push(
      ...judgePointer(control, rest.signature, hover?.signature, pressed?.signature, place),
    );
    const after = await pageMark(page);
    if (after.layered !== before.layered || Math.abs(after.count - before.count) > 2) {
      await options.reopen();
    }
  }
  return findings;
}

/**
 * The findings of one control's hover and press.
 */
function judgePointer(
  control: ElementRecord,
  rest: string,
  hover: string | undefined,
  pressed: string | undefined,
  place: FindingPlace,
): Finding[] {
  const label = labelOf(control);
  const findings: Finding[] = [];
  // The current choice of a group (the selected tab) may keep its look under the pointer.
  if (hover !== undefined && hover === rest && !control.selected) {
    findings.push(reportFor(PROBE_RULES.hoverMissing, control, place, {
      message: `${label} looks the same under the pointer as at rest`,
      hint: "give it the design system's hover fill for its kind",
    }));
  }
  if (hover !== undefined && pressed !== undefined && pressed === hover && hover !== rest) {
    findings.push(reportFor(PROBE_RULES.pressedMissing, control, place, {
      message: `${label} looks the same pressed as hovered`,
      hint: "give it the design system's pressed fill or scale for its kind",
    }));
  }
  return findings;
}

/**
 * Makes motion end at once on the page, before any reading.
 */
export async function freezeMotion(page: CheckPage): Promise<void> {
  await page.evaluate(FREEZE_MOTION);
}
