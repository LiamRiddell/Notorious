/**
 * @module
 * How onboarding ends: its state is cleared, the board its first project made is opened when
 * there is one, and Settings opens on a section when the step asked for one.
 */
import { useAppStore } from "./store/appStore.ts";

/**
 * Ends onboarding. Opens the board with the tree id `board`, if the vault has one by that id,
 * then Settings on `section` when one is given.
 *
 * @param board The tree id of the first project's board, or null when the project was skipped.
 * @param section The Settings section to open after, if any.
 */
export function endOnboarding(board: string | null, section?: "agents"): void {
  const { setOnboarding, openBoard, openSettings, app } = useAppStore.getState();
  setOnboarding(null);
  const entry = app?.entries.find((item) => item.id === board);
  if (entry !== undefined) openBoard(entry);
  if (section !== undefined) openSettings(section);
  else keepFocusOnFirstControl();
}

/**
 * What the first control of a screen is found in: a document, or a test's stand-in for one.
 */
export interface ControlRoot {
  readonly querySelector: (selector: string) => unknown;
}

/**
 * The first control a person can use on the screen: the first button or field in the main area,
 * which is the screen's own content and never the navigation panel.
 */
const FIRST_CONTROL = "main :is(button, input, textarea, select, [tabindex='0']):not([disabled])";

/**
 * Puts the keyboard on the first control of `root`'s main area, and answers whether there was one.
 */
export function focusFirstControl(root: ControlRoot): boolean {
  const control = root.querySelector(FIRST_CONTROL);
  if (typeof control !== "object" || control === null) return false;
  const focus: unknown = Reflect.get(control, "focus");
  if (typeof focus !== "function") return false;
  Reflect.apply(focus, control, []);
  return true;
}

/**
 * How many frames the screen after onboarding is given to draw its first control.
 */
export const FOCUS_FRAMES = 60;

/**
 * Onboarding's last step is gone from the page, so the keyboard would rest on nothing. Once the
 * next screen has drawn, it goes to that screen's first control. It waits a few frames for the
 * screen, and leaves the keyboard alone when the person already put it somewhere, or a
 * sheet that waited for the setup has it: behind an open sheet, Escape would not close it (#4212).
 */
function keepFocusOnFirstControl(): void {
  if (typeof document === "undefined" || typeof requestAnimationFrame !== "function") return;
  let frames = 0;
  const attempt = () => {
    const resting = document.activeElement;
    if (resting !== null && resting.closest("main, [aria-modal='true']") !== null) return;
    frames += 1;
    if (!focusFirstControl(document) && frames < FOCUS_FRAMES) requestAnimationFrame(attempt);
  };
  requestAnimationFrame(attempt);
}
