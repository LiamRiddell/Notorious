/**
 * @module
 * The window dock's reservation (agent chat step 2, docs/features/agent-chat.md section 15): an
 * end strip a window layer asks for, which the screens lay out beside. A layer reserves a width
 * through its own port and releases it when it draws no column, so a screen under a plugin that is
 * off sees no strip and lays out exactly as before. The strip is on the window's end side (the
 * right in a left to right language, the left in a right to left one), under the title bar.
 *
 * The sum of every layer's grant is held to the widest panel the app draws (`inspector-width-max`,
 * the same limit the board's own side panel has), each layer is told what it was granted, and the
 * window lays out no more than `dockRoom` leaves in a narrow window, which is also the most any
 * grant can be, so the width a layer is told is the width it gets. A width that is not a finite
 * number is refused and releases what the layer held, so a bad measure never leaves a strip behind. At most
 * `MAX_DOCK_LAYERS` layers hold a reservation at once.
 *
 * ```mermaid
 * flowchart LR
 *   LAYER["A window layer"] -->|"port.reserve(width)"| STORE["Reservations by layer"]
 *   LAYER -->|"unmount or port.release()"| STORE
 *   STORE -->|"windowDockWidth()"| DOCK["NavigationDock: the end strip"]
 *   DOCK --> SCREEN["The screen lays out beside it"]
 * ```
 */
import { SIZE } from "@notorious/ui";
import { create } from "zustand";

/**
 * The widest the strip is, in pixels: the board's widest side panel.
 */
export const MAX_DOCK_WIDTH: number = SIZE["inspector-width-max"];

/**
 * The most layers that hold a reservation at once.
 */
export const MAX_DOCK_LAYERS = 16;

/**
 * What one layer may do with the strip.
 */
export interface WindowDockPort {
  /**
   * Asks for `width` pixels at the window's end for this layer, or changes what it holds, and
   * answers the width it was granted: what it asked for, less what the widest panel leaves after
   * the other layers' shares, so two layers asking for the most never both hold it. 0 means none
   * is held: a width that is not a positive number releases the layer's share, and a layer past
   * the limit or with no room left (a narrow window, `dockRoom`) holds nothing. The grant never
   * exceeds the room the window can lay out, and a layer is handed the room as it changes
   * (`WindowLayerProps.room`), so it reserves again when the window is resized.
   */
  reserve(width: number): number;
  /**
   * Gives back what this layer holds; nothing held changes nothing.
   */
  release(): void;
}

/**
 * The reservations cut to fit `room`: layers keep their grants in the order they took them until
 * the room is used, a layer left with nothing holds nothing, and the map is returned as it is
 * when it already fits, so a window that grew changes nothing.
 */
export function fitReservations(
  held: ReadonlyMap<string, number>,
  room: number,
): ReadonlyMap<string, number> {
  let total = 0;
  for (const width of held.values()) total += width;
  if (total <= room) return held;
  const fitted = new Map<string, number>();
  let left = room;
  for (const [layer, width] of held) {
    const kept = Math.max(0, Math.min(width, left));
    if (kept > 0) fitted.set(layer, kept);
    left -= kept;
  }
  return fitted;
}

/**
 * The reservations by layer, and what changes them.
 */
interface WindowDockState {
  readonly reservations: ReadonlyMap<string, number>;
  /**
   * The widest strip the window can lay out now, which the dock sets as the window and the
   * navigation panel change (`dockRoom`). A grant never exceeds it.
   */
  readonly room: number;
  /**
   * The width the screen laid out beside the strip: what the title bar gives up at the window's
   * end, so a docked column stands the window's full height with the bar beside it. 0 with no
   * strip drawn.
   */
  readonly laidOut: number;
  setRoom(room: number): void;
  setLaidOut(width: number): void;
  hold(layer: string, width: number | null): number;
}

/**
 * The reservations the layers hold now.
 */
export const useWindowDockStore = create<WindowDockState>((set, get) => ({
  reservations: new Map(),
  room: MAX_DOCK_WIDTH,
  laidOut: 0,
  setLaidOut: (width) => {
    const next = Number.isFinite(width) ? Math.max(0, width) : 0;
    if (get().laidOut !== next) set({ laidOut: next });
  },
  setRoom: (room) => {
    const next = Number.isFinite(room) ? Math.min(MAX_DOCK_WIDTH, Math.max(0, room)) : 0;
    // A grant never exceeds the room: a window that shrank under a held strip cuts it to fit.
    const { room: before, reservations } = get();
    const fitted = fitReservations(reservations, next);
    if (before !== next || fitted !== reservations) set({ room: next, reservations: fitted });
  },
  hold: (layer, width) => {
    const held = get().reservations;
    const usable = width !== null && Number.isFinite(width) && width > 0;
    if (!usable) {
      if (held.has(layer)) {
        set({ reservations: new Map([...held].filter(([name]) => name !== layer)) });
      }
      return 0;
    }
    if (!held.has(layer) && held.size >= MAX_DOCK_LAYERS) return 0;
    let others = 0;
    for (const [name, taken] of held) if (name !== layer) others += taken;
    const granted = Math.max(0, Math.min(width, get().room - others));
    if (granted === 0) {
      if (held.has(layer)) {
        set({ reservations: new Map([...held].filter(([name]) => name !== layer)) });
      }
      return 0;
    }
    if (held.get(layer) !== granted) set({ reservations: new Map(held).set(layer, granted) });
    return granted;
  },
}));

/**
 * The width of the strip the layers hold together, never above `MAX_DOCK_WIDTH`; 0 when none
 * holds any.
 */
export function windowDockWidth(reservations: ReadonlyMap<string, number>): number {
  let total = 0;
  for (const width of reservations.values()) total += width;
  return Math.min(total, MAX_DOCK_WIDTH);
}

/**
 * The widest strip the window can lay out now, drawn again as it changes: the room a layer is
 * handed, so it never places a column wider than the window can make room for.
 */
export function useWindowDockRoom(): number {
  return useWindowDockStore((state) => state.room);
}

/**
 * The width of the end strip now, drawn again as it changes.
 */
export function useWindowDockWidth(): number {
  return useWindowDockStore((state) => windowDockWidth(state.reservations));
}

/**
 * The width of the strip the screen has laid out, which the title bar leaves at the window's end
 * (0 with no strip), drawn again as it changes.
 */
export function useWindowDockLaidOut(): number {
  return useWindowDockStore((state) => state.laidOut);
}

/**
 * The least width the screen keeps beside the strip and the navigation panel, in pixels (the
 * `screen-min-width` token, chat specification 2.4).
 */
export const MIN_SCREEN_WIDTH: number = SIZE["screen-min-width"];

/**
 * The most of the strip the window can lay out for a window `windowWidth` wide with the navigation
 * panel docked (`navigationWidth` pixels, or 0 when it is not): what is left after the panel and
 * the least width the screen keeps, never below 0 and never above `MAX_DOCK_WIDTH`. A width that is
 * not a finite number leaves none.
 */
export function dockRoom(windowWidth: number, navigationWidth: number): number {
  if (!Number.isFinite(windowWidth) || !Number.isFinite(navigationWidth)) return 0;
  const left = windowWidth - Math.max(0, navigationWidth) - MIN_SCREEN_WIDTH;
  return Math.min(MAX_DOCK_WIDTH, Math.max(0, left));
}

/**
 * The port of the layer named `layer`: its own reservation, apart from every other layer's.
 */
export function windowDockPort(layer: string): WindowDockPort {
  return {
    reserve: (width) => useWindowDockStore.getState().hold(layer, width),
    release: () => void useWindowDockStore.getState().hold(layer, null),
  };
}
