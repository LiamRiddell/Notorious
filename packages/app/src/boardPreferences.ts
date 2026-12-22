/**
 * @module
 * This device's board preferences from the board menu (#148): how the wheel moves the board
 * (Mouse or trackpad), whether collaborators' cursors show, whether moved blocks line up
 * with the others (Align objects), and whether the selection toolbar shows on every selection
 * or only from the keyboard (#101), and whether a released block is joined to the one near it
 * (#508). The core keeps each as a preference; this reads them, a
 * missing or unknown value as its default, and hands them to the board on screen.
 */
import { useEffect, useMemo } from "react";
import type { NavigationMode, WheelChoice } from "@notorious/canvas";
import { useAppStore } from "./store/appStore.ts";
import type { Preferences } from "./types.ts";
import { pageFeatureIsOn } from "./pagePlugins.ts";

/**
 * The held feature of Toolbar on select's keyboard choice (ADR-0421).
 */
export const TOOLBAR_KEYBOARD = "canvas.toolbarKeyboard";

/**
 * The board preferences as the board uses them.
 */
export interface BoardPreferences {
  /**
   * How the wheel is read: from each burst of events, or always as a mouse or a touchpad.
   */
  readonly navigation: NavigationMode;
  /**
   * What a mouse wheel does: pans the board, or zooms it (design specification 4.18.7).
   */
  readonly wheel: WheelChoice;
  /**
   * Whether other people's and agents' cursors are drawn.
   */
  readonly cursors: boolean;
  /**
   * Whether moved, resized and drawn blocks line up with the others, with guides.
   */
  readonly alignment: boolean;
  /**
   * Whether being brought to another person's view moves this person's view (#184).
   */
  readonly bringing: boolean;
  /**
   * Whether the selection toolbar shows only once the keyboard goes to it (#101).
   */
  readonly toolbarKeyboardOnly: boolean;
  /**
   * Whether releasing a dragged block joins it to the block nearest it (#508).
   */
  readonly proximityConnect: boolean;
  /**
   * Whether a pen stroke that is clearly a shape, a line or a scribble becomes that (#168).
   */
  readonly smartDrawing: boolean;
  /**
   * Whether every marquee takes only the blocks it covers at least 90 percent (#2965).
   */
  readonly preciseSelection: boolean;
}

/**
 * Every board preference at its default.
 */
export const BOARD_PREFERENCE_DEFAULTS: BoardPreferences = Object.freeze({
  navigation: "auto",
  wheel: "pans",
  cursors: true,
  alignment: true,
  bringing: true,
  toolbarKeyboardOnly: false,
  proximityConnect: false,
  smartDrawing: false,
  preciseSelection: false,
});

/**
 * The board preferences as the core keeps them, each perhaps missing.
 */
export type KeptBoardPreferences = {
  readonly [
    Name in
      | "navigation"
      | "wheel"
      | "cursors"
      | "alignment"
      | "bringing"
      | "toolbar"
      | "proximity"
      | "smartDrawing"
      | "precise"
  ]?:
    | Preferences[Name]
    | undefined;
};

/**
 * The board preferences in kept preferences: a value that is missing or not one of its choices
 * reads as the default, so an older core that keeps none of them changes nothing.
 */
export function boardPreferences(kept: KeptBoardPreferences | null | undefined): BoardPreferences {
  const navigation = kept?.navigation;
  return {
    navigation: navigation === "mouse" || navigation === "trackpad" ? navigation : "auto",
    wheel: kept?.wheel === "zooms" ? "zooms" : "pans",
    cursors: kept?.cursors !== "hidden",
    alignment: kept?.alignment !== "off",
    bringing: kept?.bringing !== "ignore",
    // The keyboard-only toolbar is held back for the alpha (ADR-0421): a kept choice of it waits.
    toolbarKeyboardOnly: kept?.toolbar === "keyboard" && pageFeatureIsOn(TOOLBAR_KEYBOARD),
    proximityConnect: kept?.proximity === "on",
    smartDrawing: kept?.smartDrawing === "on",
    preciseSelection: kept?.precise === "on",
  };
}

/**
 * What the board needs to follow the board preferences.
 */
export interface PreferenceTarget {
  setNavigationMode(mode: NavigationMode, wheel: WheelChoice): void;
  setCursorsShown(shown: boolean): void;
  setAlignment(enabled: boolean): void;
  setBringing(allowed: boolean): void;
  setToolbarKeyboardOnly(only: boolean): void;
  setProximityConnect(on: boolean): void;
  setSmartDrawing(on: boolean): void;
  setPreciseSelection(on: boolean): void;
  setPenPressure(on: boolean): void;
}

/**
 * The board preferences kept on this device, handed to the board on screen whenever they or the
 * board change.
 */
export function useBoardPreferences(target: PreferenceTarget | null): BoardPreferences {
  const penPressure = useAppStore((state) => state.app?.penPresets?.pressure !== false);
  // One selector per preference, so the board hears of a change to any one of them.
  const navigation = useAppStore((state) => state.app?.preferences?.navigation);
  const wheel = useAppStore((state) => state.app?.preferences?.wheel);
  const cursors = useAppStore((state) => state.app?.preferences?.cursors);
  const alignment = useAppStore((state) => state.app?.preferences?.alignment);
  const bringing = useAppStore((state) => state.app?.preferences?.bringing);
  const toolbar = useAppStore((state) => state.app?.preferences?.toolbar);
  const proximity = useAppStore((state) => state.app?.preferences?.proximity);
  const smartDrawing = useAppStore((state) => state.app?.preferences?.smartDrawing);
  const precise = useAppStore((state) => state.app?.preferences?.precise);
  const read = useMemo(
    () =>
      boardPreferences({
        navigation,
        wheel,
        cursors,
        alignment,
        bringing,
        toolbar,
        proximity,
        smartDrawing,
        precise,
      }),
    [navigation, wheel, cursors, alignment, bringing, toolbar, proximity, smartDrawing, precise],
  );
  useEffect(() => {
    if (target === null) return;
    target.setNavigationMode(read.navigation, read.wheel);
    target.setCursorsShown(read.cursors);
    target.setAlignment(read.alignment);
    target.setBringing(read.bringing);
    target.setToolbarKeyboardOnly(read.toolbarKeyboardOnly);
    target.setProximityConnect(read.proximityConnect);
    target.setSmartDrawing(read.smartDrawing);
    target.setPreciseSelection(read.preciseSelection);
    target.setPenPressure(penPressure);
  }, [target, read, penPressure]);
  return read;
}
