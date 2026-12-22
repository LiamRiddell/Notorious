/**
 * @module
 * The block header from the keyboard (design specification §3.4): the header's buttons as the
 * board's hidden mirror offers them, Tab from the selected block into them in the pill's order (the
 * kind's own, the chevron, More) and on to the context toolbar, Shift+Tab back, Escape back to the
 * block, and Enter or Space pressing one as a press on it does. The header layer draws the one
 * focus ring on the button the keyboard is on. An agent's name chip over its hold or selection is
 * the last stop after the buttons: Enter or Space on it opens the agent's chat as a press on the
 * chip does (#1914), and the overlay rings the chip while the keyboard is on it. Tab past the last
 * chip is left to the browser, so the keyboard leaves the board. Shift+F10 and the menu key open
 * the block's menu below its More, never over the header itself.
 *
 * ```mermaid
 * flowchart LR
 *   STOP["Board stop: Tab"] -->|"one block with buttons"| FIRST["First mirror button"]
 *   FIRST -->|"Tab"| NEXT["Next button"] -->|"Tab past the last"| BAR["app.toolbar.focus"]
 *   FIRST -->|"Escape, Shift+Tab"| STOP
 *   FIRST -->|"focus"| RING["Header layer: focusAction"]
 *   FIRST -->|"Enter, Space"| PRESS["Fold, More, the kind's command"]
 *   NEXT -->|"Tab"| CHIP["Agent chip: ringed on the board"]
 *   CHIP -->|"Enter, Space"| CHAT["app.chat.open"]
 *   CHIP -->|"Tab past the last chip"| LEAVE["Browser's Tab leaves the board"]
 *   CHIP -->|"Escape, Shift+Tab"| STOP
 * ```
 */
import {
  ACTION_PADDING,
  AGENT_CHIP_COMMAND,
  type Camera,
  type DrawnAction,
  type Point,
  type Rect,
  type SceneBlock,
} from "@notorious/canvas";
import { translate } from "./language.ts";
import { blockName, type MirrorButton, NO_MIRROR_BUTTONS, plainText } from "./boardMirror.ts";
import { mapFactsFrom, type MapFactsOf, NO_MAP_FACTS } from "./mapMirror.ts";
import {
  connectionsFrom,
  type ConnectionsOf,
  type MirrorLine,
  NO_CONNECTIONS,
} from "./lineMirror.ts";
import type { KeyPress } from "./keyboard/keyPress.ts";
import { BOARD_STOP } from "./boardFocus.ts";

/**
 * The attribute each of the mirror's header buttons carries: the button's id in the pill.
 */
export const HEADER_BUTTON = "data-header-button";

/**
 * The attribute each of the mirror's agent chip buttons carries.
 */
export const AGENT_CHIP = "data-agent-chip";

/**
 * What the keys read of the header layer: the buttons a block's header offers, where one is on
 * screen, and where the focus ring goes.
 */
export interface HeaderLayer {
  actionsOf(id: string): readonly DrawnAction[];
  actionRect(id: string, action: string, camera: Camera): Rect | null;
  focusAction(id: string | null, action: string | null): void;
  /**
   * Tells the layer the keyboard is on the board's stop, so the selected block's pill takes the
   * focus ring (§3.3, Focus visible); a layer without it draws none.
   */
  focusStop?(on: boolean): void;
}

/**
 * What the keys read of the scene.
 */
export interface HeaderScene {
  readonly selection: readonly string[];
  readonly camera: Camera;
  readonly headers: HeaderLayer;
  block(id: string): SceneBlock | undefined;
  /**
   * The agents with a name chip on the board, and the ring the keyboard puts on one (#1914).
   */
  readonly agentChips?: {
    names(): readonly string[];
    focus(name: string | null): void;
  };
  /**
   * The lines among the blocks, which the mirror reads a mind map's levels from (#1833).
   */
  connectors?(): readonly MirrorLine[];
}

/**
 * What the header's keys run: a registered command, and the block's menu from the keyboard.
 */
export interface HeaderChrome {
  command(name: string, input: unknown): void;
  menu(): void;
}

/**
 * The block header's keys and buttons, as the board's mirror and its key dispatcher use them.
 */
export interface HeaderKeys {
  /**
   * The buttons block `id`'s header offers, named, in the pill's order.
   */
  buttons(id: string): readonly MirrorButton[];
  /**
   * What the mirror says of each block of a mind map: its level and children, built from the lines
   * as they are now.
   */
  mapFacts(): MapFactsOf;
  /**
   * The lines at each block, named for the mirror: the block at the other end and its arrow.
   */
  connections(): ConnectionsOf;
  /**
   * Presses button `action` of the one selected block's header, as a press on it does.
   */
  press(action: string): void;
  /**
   * The keyboard came to button `action` of the selected block's header, or left it (null).
   */
  focused(action: string | null): void;
  /**
   * The agents with a name chip on the board now, each once, for the mirror to offer as buttons.
   */
  chips(): readonly string[];
  /**
   * Opens the chat of the agent called `name` from its chip, as a press on the chip does, if the
   * agent still has a chip on the board: an agent that has left opens nothing.
   */
  openChip(name: string): void;
  /**
   * The keyboard came to the chip of the agent called `name`, or left it (null).
   */
  chipFocused(name: string | null): void;
  /**
   * The keyboard came to the board's stop, or left it: the one selected block's header pill is
   * ringed while it is there, and only when the browser would show a focus ring (focus visible).
   */
  stopFocused(on: boolean): void;
  /**
   * Takes Tab on the board's stop into the header's buttons, and Tab, Shift+Tab and Escape on
   * one; false for every other press, which goes on to the board's keys.
   */
  key(press: KeyPress, target: EventTarget | null): boolean;
}

/**
 * No chips, made once.
 */
export const NO_CHIPS: readonly string[] = Object.freeze([]);

/**
 * A button's words: a kind's own, else Fold or Unfold for the chevron, More for More.
 */
function buttonLabel(action: DrawnAction, collapsed: boolean): string {
  if (action.label !== null) return plainText(action.label) || action.id;
  if (action.id === "fold") return translate(collapsed ? "hdr.unfold" : "hdr.fold");
  return translate("hdr.more");
}

/**
 * The one selected block, or undefined with none or several.
 */
function onlySelected(scene: HeaderScene | null): string | undefined {
  const [only, second] = scene?.selection ?? [];
  return second === undefined ? only : undefined;
}

/**
 * Where the keyboard opens the menu of the one selected block: below its header's More, at its
 * start, while the pill shows it; null otherwise, and the menu opens where it did before.
 */
export function moreAnchor(
  scene: HeaderScene,
): { readonly at: Point; readonly block: string } | null {
  const id = onlySelected(scene);
  if (id === undefined) return null;
  const rect = scene.headers.actionRect(id, "more", scene.camera);
  if (rect === null) return null;
  return { at: { x: rect.x, y: rect.y + rect.h + ACTION_PADDING }, block: id };
}

/**
 * The block header's keys over a scene read when asked, running through `chrome`.
 */
export function headerKeys(scene: () => HeaderScene | null, chrome: HeaderChrome): HeaderKeys {
  const press = (action: string) => {
    const current = scene();
    const id = onlySelected(current);
    if (current === null || id === undefined) return;
    const drawn = current.headers.actionsOf(id).find((each) => each.id === action);
    if (drawn === undefined) return;
    // A kind's own button runs its command; More opens the menu; the chevron folds or unfolds.
    if (drawn.command !== null) return chrome.command(drawn.command.name, drawn.command.input);
    if (drawn.id !== "fold") return chrome.menu();
    const folded = current.block(id)?.collapsed === true;
    chrome.command(folded ? "board.block.expand" : "board.block.collapse", { ids: [id] });
  };
  return {
    // Named for the mirror: the chevron by the way a press turns it.
    buttons(id) {
      const current = scene();
      if (current === null) return NO_MIRROR_BUTTONS;
      const actions = current.headers.actionsOf(id);
      if (actions.length === 0) return NO_MIRROR_BUTTONS;
      const folded = current.block(id)?.collapsed === true;
      return actions.map((action) => ({ action: action.id, label: buttonLabel(action, folded) }));
    },
    mapFacts() {
      const current = scene();
      if (current === null) return NO_MAP_FACTS;
      return mapFactsFrom((id) => current.block(id), current.connectors?.() ?? []);
    },
    connections() {
      const current = scene();
      if (current === null) return NO_CONNECTIONS;
      const nameOf = (id: string) => {
        const block = current.block(id);
        return block === undefined ? undefined : blockName(block);
      };
      return connectionsFrom(current.connectors?.() ?? [], nameOf);
    },
    press,
    chips: () => scene()?.agentChips?.names() ?? NO_CHIPS,
    // A chip whose agent has just gone is not pressed: the hit test's rule, kept for the keyboard.
    openChip(name) {
      if (scene()?.agentChips?.names().includes(name) !== true) return;
      chrome.command(AGENT_CHIP_COMMAND.name, AGENT_CHIP_COMMAND.input);
    },
    chipFocused: (name) => scene()?.agentChips?.focus(name),
    // The ring is drawn on the one selected block's button, or taken off.
    focused(action) {
      const current = scene();
      const id = onlySelected(current);
      current?.headers.focusAction(action === null ? null : id ?? null, action);
    },
    stopFocused: (on) => scene()?.headers.focusStop?.(on),
    key: (pressed, target) => headerKey(pressed, target, chrome),
  };
}

/**
 * What Tab visits inside the board's stop: the header's buttons, then the agents' chips.
 */
const STOPS = `[${HEADER_BUTTON}], [${AGENT_CHIP}]`;

/**
 * Whether a press is Tab or Shift+Tab with no other modifier.
 */
function plainTab(press: KeyPress): boolean {
  return press.key === "Tab" && !press.ctrlKey && !press.metaKey && !press.altKey;
}

/**
 * Tab on the board's stop into its first header button, and Tab, Shift+Tab and Escape on one.
 */
function headerKey(press: KeyPress, target: EventTarget | null, chrome: HeaderChrome): boolean {
  if (typeof Element === "undefined" || !(target instanceof Element)) return false;
  if (target.hasAttribute(BOARD_STOP)) {
    if (!plainTab(press) || press.shiftKey) return false;
    const first = target.querySelector<HTMLElement>(STOPS);
    first?.focus({ preventScroll: true });
    return first !== null;
  }
  const button = target.closest(STOPS);
  const stop = button?.closest<HTMLElement>(`[${BOARD_STOP}]`) ?? null;
  if (button === null || stop === null) return false;
  if (press.key === "Escape") {
    stop.focus({ preventScroll: true });
    return true;
  }
  if (!plainTab(press)) return false;
  const all = [...stop.querySelectorAll<HTMLElement>(STOPS)];
  const next = all[all.findIndex((each) => each === button) + (press.shiftKey ? -1 : 1)];
  // Past the last chip the key is not handled, so the browser's own Tab leaves the board: the
  // keyboard is never trapped in the stop (WCAG 2.1.2).
  if (next === undefined && !press.shiftKey && button.hasAttribute(AGENT_CHIP)) return false;
  if (next !== undefined) next.focus({ preventScroll: true });
  else stop.focus({ preventScroll: true });
  // Past the last header button, on to the selection's context toolbar (§3.4).
  if (next === undefined && !press.shiftKey) chrome.command("app.toolbar.focus", {});
  return true;
}
