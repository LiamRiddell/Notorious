/**
 * @module
 * Which agent's name chip is under a point (#1914, design specification 4.15): the chip an agent's
 * hold or selection carries over the board, drawn into the overlay's canvas, which takes no pointer
 * itself, so the scene finds it from the same shapes the overlay draws it from. A press on it opens
 * that agent's thread (the app says which command); a chip of a person is never one, so a press
 * there goes to the board as it did, also where a person's chip is drawn over part of an agent's.
 * Chips are found in the order they are drawn, last drawn first, so the one on top is the one
 * pressed.
 *
 * ```mermaid
 * flowchart LR
 *   FRAME["the overlay's locks and peer selections"] --> RECTS["each agent chip's rectangle on screen"]
 *   RECTS --> HIT{"the point inside one?"}
 *   HIT -->|"yes"| NAME["that agent's name"]
 *   HIT -->|"no"| NONE["none: the board takes the press"]
 * ```
 */
import type { Point, Rect } from "./camera.ts";
import type { Camera } from "./camera.ts";
import { chipRaise, NAME_PILL, namePillWidth } from "./namePills.ts";
import type { OverlayLock } from "./overlay/overlayTypes.ts";
import { shortName } from "./overlay/overlayShapes.ts";
import { type OverlayPeerSelection, peerPillRect } from "./peerSelections.ts";
import { ringLine } from "./selectionLine.ts";

/**
 * What the chips are found from: the holds and selections the overlay draws, the camera and the
 * size of the screen they are drawn on, the chip's typeface and the gap a hold's ring keeps from
 * its block.
 */
export interface AgentChipFrame {
  readonly locks: readonly OverlayLock[];
  readonly peers: readonly OverlayPeerSelection[];
  readonly camera: Camera;
  readonly screen: { readonly width: number; readonly height: number };
  readonly font: string;
  readonly ringGap: number;
}

/**
 * The command a press on an agent's chip runs, registered by the app as a view command and so
 * also a tool an agent can call: it opens the agent chat as a floating window, the built-in agent's
 * (open question 52, #1914). The one place the choice is made.
 */
export const AGENT_CHIP_COMMAND = Object.freeze({
  name: "app.chat.open",
  input: Object.freeze({ shape: "floating" }),
});

/**
 * The most chips looked at in one press, so a board where thousands of agents hold blocks costs a
 * bounded walk.
 */
export const MOST_CHIPS = 1_000;

/**
 * Whether `point` is inside `rect`, edges included; false for a rectangle or point that is not
 * numbers.
 */
function inside(rect: Rect, point: Point): boolean {
  return Number.isFinite(rect.x + rect.y + rect.w + rect.h + point.x + point.y) &&
    point.x >= rect.x && point.x <= rect.x + rect.w && point.y >= rect.y &&
    point.y <= rect.y + rect.h;
}

/**
 * Whether every number of `rect` is finite.
 */
function finiteRect(rect: Rect): boolean {
  return Number.isFinite(rect.x + rect.y + rect.w + rect.h);
}

/**
 * One chip as drawn: whose it is, whether that is an agent, and where it stands on screen.
 */
export interface ChipRect {
  readonly name: string;
  readonly agent: boolean;
  readonly rect: Rect;
}

/**
 * Walks the chips in the order a press looks at them, the one drawn last first, each as its name,
 * whether it is an agent's and its rectangle on screen, until `visit` answers true or MOST_CHIPS
 * have been looked at. The chip of an agent's hold sits above its ring's start corner, the chip of
 * an agent's selection at the top start of its outermost ring, each placed as the overlay draws it.
 */
function walkChips(frame: AgentChipFrame, visit: (chip: ChipRect) => boolean): void {
  let looked = 0;
  // The selections are drawn first and the holds over them, each list in order, so the holds are
  // looked at first, each list from its last. Every chip is looked at, a person's too, because it
  // may be drawn over part of an agent's: the chip on top at the point is the one pressed, and a
  // person's chip there is the board's, never the agent's under it.
  for (const lock of frame.locks.toReversed()) {
    if (looked++ >= MOST_CHIPS) return;
    const line = ringLine(frame.camera, lock.rect, lock.radius ?? 0, {
      gap: frame.ringGap,
      width: 2,
    });
    if (line === null) continue;
    const agent = lock.agent === true;
    const width = namePillWidth(shortName(lock.name), frame.font, agent);
    const rect = {
      x: Math.round(line.x - 1),
      y: Math.round(line.y - 1 - NAME_PILL.height - 2 - chipRaise(lock.chipRaise)),
      w: width,
      h: NAME_PILL.height,
    };
    if (visit({ name: lock.name, agent, rect })) return;
  }
  for (const shape of frame.peers.toReversed()) {
    if (looked++ >= MOST_CHIPS) return;
    const agent = shape.agent === true;
    const width = namePillWidth(shape.label, frame.font, agent);
    const rect = peerPillRect(shape, width, frame.camera, frame.screen);
    if (visit({ name: shape.label, agent, rect })) return;
  }
}

/**
 * The name of the agent whose chip is under the screen point `at`, or undefined when none is: the
 * chip on top at the point decides, so a person's chip drawn over an agent's gives the press to
 * the board.
 */
export function agentChipAt(at: Point, frame: AgentChipFrame): string | undefined {
  let found: string | undefined;
  walkChips(frame, (chip) => {
    if (!inside(chip.rect, at)) return false;
    found = chip.agent ? chip.name : undefined;
    return true;
  });
  return found;
}

/**
 * The names of the agents that have a chip on the board now, each once, in the order the keyboard
 * visits them (the chip drawn first first), so a keyboard can reach every chip a pointer can press.
 */
export function agentChipNames(frame: AgentChipFrame): readonly string[] {
  const names = new Set<string>();
  walkChips(frame, (chip) => {
    if (chip.agent && finiteRect(chip.rect)) names.add(chip.name);
    return false;
  });
  return [...names].toReversed();
}

/**
 * Where the chip of the agent called `name` stands on screen, or null when it has none (its hold
 * or selection is gone or off screen): the one drawn on top when it has several.
 */
export function agentChipRect(name: string, frame: AgentChipFrame): Rect | null {
  let found: Rect | null = null;
  walkChips(frame, (chip) => {
    if (!chip.agent || chip.name !== name) return false;
    found = chip.rect;
    return true;
  });
  return found;
}

/**
 * The agent chips as the board's own scene holds them (#1914): a press finds the chip at a point,
 * the keyboard lists the chips, and the keyboard's ring sits on one of them, which the overlay
 * draws. The frame is read when asked, never kept, so every answer is of the board as it is now.
 */
export class AgentChips {
  #focused: string | null = null;
  readonly #frame: () => AgentChipFrame;
  readonly #redraw: () => void;

  constructor(frame: () => AgentChipFrame, redraw: () => void) {
    this.#frame = frame;
    this.#redraw = redraw;
  }

  /**
   * The agent whose chip is at the screen point `at`, or undefined; a press there opens its thread.
   */
  at(at: Point): string | undefined {
    return agentChipAt(at, this.#frame());
  }

  /**
   * The names of the agents with a chip on the board now, each once, in the keyboard's order.
   */
  names(): readonly string[] {
    return agentChipNames(this.#frame());
  }

  /**
   * Puts the keyboard's ring on the chip of the agent called `name`, or takes it off (null), and
   * draws the overlay again when that changes. A name with no chip draws no ring.
   */
  focus(name: string | null): void {
    if (name === this.#focused) return;
    this.#focused = name;
    this.#redraw();
  }

  /**
   * The rectangle of the chip the keyboard is on, or null with none or when its agent has left.
   */
  focusedRect(): Rect | null {
    return this.#focused === null ? null : agentChipRect(this.#focused, this.#frame());
  }
}
