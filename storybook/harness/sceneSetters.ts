/**
 * @module
 * The harness's setters that pass a device setting straight to the real scene: whether moved blocks
 * line up with the others,, how the wheel moves the board and Precise selection (#2965). They live here so the board harness file,
 * already over the size limit, does not grow with each setting.
 */
import type { BoardScene } from "@notorious/canvas";

/**
 * The setters the harness state offers for the scene's own settings.
 */
export interface SceneSetters {
  /**
   * Sets how the wheel moves the board, and what a mouse wheel does.
   */
  setNavigationMode: BoardScene["setNavigationMode"];
  /**
   * Turns the alignment guides on or off.
   */
  setAlignment(enabled: boolean): void;
  /**
   * Turns Precise selection on or off, as the board screen does with the device's preference.
   */
  setPreciseSelection(on: boolean): void;
}

/**
 * Builds the setters over one scene.
 *
 * @param scene The real scene the harness drives.
 * @returns The setters, each passing its value to the scene.
 */
export function sceneSetters(scene: BoardScene): SceneSetters {
  return {
    setNavigationMode: (mode, wheel) => scene.setNavigationMode(mode, wheel),
    setAlignment: (enabled) => scene.setAlignment(enabled),
    setPreciseSelection: (on) => scene.setPreciseSelection(on),
  };
}
