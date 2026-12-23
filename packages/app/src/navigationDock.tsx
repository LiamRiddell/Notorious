/**
 * @module
 * Where the navigation panel sits and how it moves (ADR-0462): it docks at the left and pushes the
 * board right in a window 800 pixels wide or more, overlays the board below that, and remembers
 * on this device whether the docked panel is open (on a first run it opens in a window 1024 wide or
 * more). The overlay is transient (ADR-0575): it starts shut, draws above the board's islands, and
 * what it does is never kept, so closing it in a narrow window does not close the docked panel of
 * the next wide one.
 *
 * The board is never resized while the panel moves. The panel slides over the ground by transform
 * alone (`duration-base`), and the layout changes once, at the slide's end when it opens and at
 * its start when it closes, so a pan or a zoom never meets a canvas that changes size every
 * frame. When the layout changes the camera is moved by the distance the board's card moved, so
 * what the person was looking at stays where it is on screen. Under reduced motion nothing slides
 * and the layout changes at once. Closing in the middle of a slide, or resizing the window across
 * 800 while it moves, takes the panel to where it was asked to be from where it is.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> closed
 *   closed --> opening: open (slides over the ground)
 *   opening --> open: slide ends (layout docks, camera follows)
 *   open --> closing: close (layout undocks, camera follows)
 *   opening --> closing: closed mid-slide
 *   closing --> opening: opened mid-slide
 *   closing --> closed: slide ends
 * ```
 */
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { SIZE, SPACING } from "@notorious/ui";
import { DURATION, motionPolicy } from "@notorious/ui/motion";
import { deviceStorage } from "./deviceStorage.ts";
import { useNavStore } from "./navStore.ts";
import { NavigationPanel } from "./navigationPanel.tsx";
import type { NotesSearch } from "./navigationNotes.ts";
import {
  cameraShift,
  type DockPhase,
  dockPhase,
  keepsChoice,
  keepStep,
  keptOpenText,
  openAtStart,
  overlayHoldsScreen,
  overlayShutsForSettings,
  PANEL_KEY,
  panelMode,
  readKeptOpen,
  resizeOutcome,
  settledPhase,
  shutsAtNarrowStart,
} from "./navigationPanelModel.ts";
import { useBoardStore } from "./store/boardStore.ts";
import { PluginWindowLayers } from "./plugins/pluginWindowLayers.tsx";
import { dockRoom, useWindowDockStore, useWindowDockWidth } from "./windowDock.ts";

/**
 * The window's width in CSS pixels as it is now, 1280 where there is no window (a render on a server).
 */
function windowWidth(): number {
  return globalThis.innerWidth ?? 1280;
}

/**
 * The window's width in CSS pixels, following a resize.
 */
function useWindowWidth(): number {
  const [width, setWidth] = useState(windowWidth);
  useEffect(() => {
    const onResize = () => setWidth(windowWidth());
    globalThis.addEventListener("resize", onResize);
    return () => globalThis.removeEventListener("resize", onResize);
  }, []);
  return width;
}

/**
 * The left edge of the board's card, or null where no board is shown.
 */
function cardLeft(): number | null {
  const card = document.querySelector(".nui-workspace[data-surface='board'] > .nui-lifted");
  return card === null ? null : card.getBoundingClientRect().left;
}

/**
 * Moves the board's camera by `distance` screen pixels, so the content keeps its place on screen
 * when the card's start edge moved by the same distance.
 */
function followWithCamera(distance: number): void {
  if (distance === 0) return;
  useBoardStore.getState().runner?.run({
    command: "app.view.pan",
    input: { x: distance, y: 0, unit: "pixels" },
  });
}

/**
 * What this device kept about the docked panel, or null when nothing is kept.
 */
function keptDocked(): boolean | null {
  return readKeptOpen(deviceStorage()?.getItem(PANEL_KEY) ?? null);
}

/**
 * Whether the panel is open when the window starts: what this device kept, else by the window's
 * width on a first run. A window narrower than the dock starts with the overlay shut, whatever was
 * kept for the docked panel (ADR-0575).
 */
function startsOpen(): boolean {
  return openAtStart(windowWidth(), keptDocked());
}

/**
 * The phase the panel is in as the window starts: never mid-slide.
 */
function startPhase(enabled: boolean, open: boolean): DockPhase {
  return enabled && open ? "open" : "closed";
}

/**
 * Gives the keyboard to the Notorious mark when it was in the panel that is about to go: a resize that
 * shuts the panel leaves it nowhere, as Escape does not (it returns it to the mark).
 */
function keepKeyboard(): void {
  const panel = document.getElementById("navigation-panel");
  if (panel !== null && panel.contains(document.activeElement)) {
    document.getElementById("titlebar-menu")?.focus();
  }
}

/**
 * Follows the open state in the navigation store: what the device kept until a command sets it,
 * and kept on the device when a choice changes it while the panel docks. Answers whether the panel
 * is open and whether it started open. `instant` is raised when the panel's state was changed by a
 * resize, so its phase goes straight there with no slide (the mode flips at the same moment, and a
 * closing slide would draw the overlay's shadow over a panel that is leaving). While Settings shows
 * nothing is kept: the dock may shut an overlay for it, and that is not the person's choice
 * (ADR-0574).
 */
function useKeptOpen(
  enabled: boolean,
  width: number,
  instant: { current: boolean },
  settingsShown: boolean,
): { readonly open: boolean; readonly first: boolean } {
  const [first] = useState(startsOpen);
  const stored = useNavStore((state) => state.docked);
  const open = stored ?? first;
  const wide = keepsChoice(width);
  // What the dock itself sets (a resize, a narrow start) is not a choice and is not kept.
  const own = useRef(false);
  const setOwn = (value: boolean) => {
    if (useNavStore.getState().docked === value) return;
    own.current = true;
    instant.current = true;
    useNavStore.getState().setDocked(value);
  };
  useLayoutEffect(() => {
    if (useNavStore.getState().docked === null) useNavStore.getState().setDocked(first);
  }, [first]);
  // A narrow start is shut, whatever the store holds: a dock redrawn by its error boundary, or a vault
  // opened after the window was narrowed, never shows the overlay unasked.
  // Width is left out of the dependencies on purpose: this runs when the dock starts working, not on
  // every resize (a resize has its own rule, resizeOutcome).
  useLayoutEffect(() => {
    if (enabled && shutsAtNarrowStart(width, useNavStore.getState().docked === true)) {
      setOwn(false);
    }
  }, [enabled]);
  const lastStored = useRef(stored);
  const paused = useRef(false);
  useEffect(() => {
    const changed = lastStored.current !== stored;
    lastStored.current = stored;
    const ours = own.current;
    if (changed) own.current = false;
    if (!enabled || stored === null) return;
    const step = keepStep({
      settingsShown,
      wasPaused: paused.current,
      wide,
      open: stored,
      kept: keptDocked(),
    });
    paused.current = step.paused;
    // Back from Settings in a window that docks, a panel kept open returns, unkept and with no slide.
    if (step.reopen) setOwn(true);
    if (step.write && changed && !ours && wide) {
      deviceStorage()?.setItem(PANEL_KEY, keptOpenText(stored));
    }
  }, [stored, enabled, wide, settingsShown]);
  // Across 800 the panel takes the state of its new mode (resizeOutcome), at once and unkept.
  const wasWide = useRef(wide);
  useEffect(() => {
    const outcome = resizeOutcome(wasWide.current, width, keptDocked());
    wasWide.current = wide;
    if (!enabled || outcome === null) return;
    if (!outcome.open) keepKeyboard();
    setOwn(outcome.open);
  }, [wide, enabled, width]);
  return { open, first };
}

/**
 * Takes the phase to where `target` asks, and on to the slide's end: when it ends (the animation's
 * end, or a timer a little longer than the slide, so a missed event never strands the panel).
 */
function usePhase(
  target: boolean,
  enabled: boolean,
  initial: boolean,
  instant: { current: boolean },
): DockPhase {
  const [phase, setPhase] = useState<DockPhase>(() => startPhase(enabled, initial));
  const want = target && enabled;
  useEffect(() => {
    setPhase((now) => dockPhase(now, want, motionPolicy.reduced() || instant.current));
    instant.current = false;
  }, [want]);
  useEffect(() => {
    if (phase !== "opening" && phase !== "closing") return;
    const slide = phase === "opening" ? DURATION["duration-base"] : DURATION["duration-swap"];
    const timer = setTimeout(() => setPhase((now) => settledPhase(now)), slide + 60);
    return () => clearTimeout(timer);
  }, [phase]);
  return phase;
}

/**
 * The end strip a window layer reserved (`windowDock.ts`), which the screen lays out beside: drawn
 * only while a layer holds a width, so with none the layout is the one without it.
 */
export function DockEnd(props: { readonly width: number }): ReactNode {
  if (!(props.width > 0)) return null;
  return <div className="nui-dock__end" data-window-dock="" style={{ width: props.width }} />;
}

/**
 * The scrim behind an overlay panel: it covers the screen beside the panel in `scrim`, and a press
 * on it closes the panel and gives the keyboard back to the Notorious mark, as Escape does (#3314).
 * It is not drawn for a docked panel, and it takes no press while the panel slides out.
 */
export function DockScrim(props: { readonly onPress: () => void }): ReactNode {
  return (
    <div
      className="nui-dock__scrim"
      data-scrim=""
      aria-hidden="true"
      onClick={() => {
        props.onPress();
        document.getElementById("titlebar-menu")?.focus();
      }}
    />
  );
}

/**
 * The panel and the screen beside it: the children are the screen under the title bar. While a
 * vault is open the plugins' window layers are drawn here too, after the screen, each in a boundary
 * of its own; a layer places itself (fixed to the window) and reserves room through its dock port.
 */
export function NavigationDock(
  props: {
    readonly children: ReactNode;
    /**
     * Whether a vault is open: before one is, there is no panel.
     */
    readonly enabled: boolean;
    /**
     * Whether Settings is shown: it has its own sidebar and takes the panel's place (ADR-0574).
     */
    readonly settingsShown: boolean;
    readonly onMainMenu: (anchor: HTMLElement) => void;
    readonly onBoardMenu: (
      board: string,
      anchor: { readonly x: number; readonly y: number },
    ) => void;
    /**
     * The panel's search of notes on every board, when the core can answer it.
     */
    readonly searchNotes?: NotesSearch;
  },
): ReactNode {
  const width = useWindowWidth();
  const instant = useRef(false);
  const { open, first } = useKeptOpen(props.enabled, width, instant, props.settingsShown);
  const phase = usePhase(open, props.enabled, first, instant);
  // Settings has its own sections for a sidebar and takes the panel's place, so there are never two
  // (ADR-0574): the panel is not drawn while Settings shows, with no slide, and comes back as it was.
  const settingsShown = props.settingsShown;
  const mode = panelMode(phase !== "closed", width);
  // An overlay left open would come back over the screen unasked when Settings is left, so it is shut
  // as Settings draws; a docked panel is only not drawn, and returns as it was, with no slide.
  useEffect(() => {
    if (overlayShutsForSettings(mode, settingsShown)) useNavStore.getState().setDocked(false);
  }, [mode, settingsShown]);
  // The layout docks once the panel has slid in, and undocks as it starts to slide out.
  const panelDocked = phase === "open" && mode === "docked";
  const docked = panelDocked && !settingsShown;
  const last = useRef<{ left: number | null; docked: boolean }>({ left: null, docked: false });
  useLayoutEffect(() => {
    const left = cardLeft();
    if (last.current.docked !== docked && last.current.left !== null && left !== null) {
      followWithCamera(cameraShift(last.current.left, left));
    }
    last.current = { left, docked };
  }, [docked]);
  // The end strip a window layer reserved (the chat's docked column): the screen lays out beside
  // it. With no layer holding any it is not drawn, so the layout is the one without it.
  const wanted = useWindowDockWidth();
  // A narrow window lays out less than was granted, never leaving the screen below its least.
  const room = dockRoom(
    width,
    // Settings keeps the panel's place, so a docked chat column does not resize as it shows.
    panelDocked ? SIZE["navigation-panel-width"] + SPACING["chrome-inset"] : 0,
  );
  useEffect(() => useWindowDockStore.getState().setRoom(room), [room]);
  const reserved = Math.min(wanted, room);
  // The title bar leaves the strip's width at the window's end, so the column is as tall as the
  // window and the bar sits beside it (#3704); a dock that goes takes the claim with it.
  useEffect(() => {
    useWindowDockStore.getState().setLaidOut(reserved);
    return () => useWindowDockStore.getState().setLaidOut(0);
  }, [reserved]);
  const close = () => useNavStore.getState().setDocked(false);
  // The overlay holds the keyboard and the screen reader while it is open and sliding in (#3924): the
  // screen behind it is inert, so Tab and a reader's cursor stay in the panel. It is released as the
  // panel starts to leave, so the keyboard can go back to the mark.
  const holding = overlayHoldsScreen(mode, phase, settingsShown);
  return (
    <div className="nui-dock" data-phase={phase} data-mode={mode} data-flow={docked}>
      {phase === "closed" || mode !== "overlay" || settingsShown
        ? null
        : <DockScrim onPress={close} />}
      {phase === "closed" || mode === "closed" || settingsShown
        ? null
        : (
          <div className="nui-dock__slot" data-flow={docked}>
            <NavigationPanel
              mode={mode === "docked" ? "docked" : "overlay"}
              onClose={close}
              onMainMenu={props.onMainMenu}
              onBoardMenu={props.onBoardMenu}
              {...(props.searchNotes === undefined ? {} : { searchNotes: props.searchNotes })}
            />
          </div>
        )}
      <div className="nui-dock__content" inert={holding}>{props.children}</div>
      <DockEnd width={reserved} />
      {/* The plugins' window layers: outside the screen's boundary, so a screen change leaves them. */}
      {props.enabled ? <PluginWindowLayers /> : null}
    </div>
  );
}
