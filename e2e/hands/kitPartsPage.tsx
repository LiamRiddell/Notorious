/**
 * @module
 * The interactive parts of the `Kit/States` story, drawn one at a time over the app's real page
 * for the focus ring scenario (#4181, ADR-0692). It is bundled for the browser by `controls.ts`
 * and gives the page `notoriousKitParts`: the parts there are, `show` to draw one, `reached` to
 * ask whether its control has the focus, and `ringFault` to read the ring of that control. Nothing
 * here gives a control the focus: the person's keys do.
 */
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { hasInsideRing, ringDrawn } from "../../packages/ui/stories/kitRing.ts";
import { STATE_PARTS } from "../../packages/ui/stories/kitStateParts.tsx";

/**
 * The parts the keyboard does not give a ring. A floating material is a surface with no control, and
 * a menu's rows are no focus stops: the highlighted row's fill is what the spec gives them (2.1.11).
 * "The caption buttons are not Tab stops, as Windows' are not, and the system menu on Alt+Space
 * reaches them by keyboard" (docs/product/ui/design-specification.md, the title bar's anatomy).
 */
const NO_KEY_PARTS = new Set(["CaptionButton", "FloatingMaterial", "MenuRow"]);

const ground = document.createElement("div");
ground.style.cssText = "position: fixed; inset: 0; z-index: 2147483647; display: grid; " +
  "place-items: center; background: var(--background);";
ground.tabIndex = -1;
document.body.append(ground);
const root = createRoot(ground);
let drawings = 0;

/**
 * What `--ring` comes to where the parts are drawn.
 */
function ringColor(): string {
  const probe = document.createElement("i");
  probe.style.color = "var(--ring)";
  ground.append(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color;
}

Reflect.set(globalThis, "notoriousKitParts", {
  names: Object.keys(STATE_PARTS).filter((name) => !NO_KEY_PARTS.has(name)),
  /**
   * Draws the part `name` alone and afresh, and answers whether its control is there. The focus
   * waits on the ground around the part, so the next Tab goes to the part's first stop.
   */
  show(name: string): boolean {
    const part = STATE_PARTS[name];
    drawings += 1;
    flushSync(() => root.render(<div key={drawings}>{part?.draw()}</div>));
    ground.focus();
    return part !== undefined && ground.querySelector(part.control) !== null;
  },
  /**
   * Whether the control of the part `name` has the focus.
   */
  reached(name: string): boolean {
    return ground.querySelector(STATE_PARTS[name]?.control ?? "none")?.matches(":focus") ?? false;
  },
  /**
   * What is wrong with the ring of the part `name`, or an empty text when it is the one ring.
   */
  ringFault(name: string): string {
    const part = STATE_PARTS[name];
    const control = part === undefined ? null : ground.querySelector(part.control);
    if (part === undefined || control === null) return `${name} is not drawn`;
    if (!control.matches(":focus-visible")) return `${name} did not take keyboard focus`;
    const holder = part.ring === undefined ? control : ground.querySelector(part.ring);
    const shadow = holder === null ? "none" : getComputedStyle(holder).boxShadow;
    const layers = shadow.split(/,(?![^(]*\))/).map((layer) => layer.trim());
    return ringDrawn(layers, ringColor(), hasInsideRing(name)) ? "" : `${name} draws ${shadow}`;
  },
});
