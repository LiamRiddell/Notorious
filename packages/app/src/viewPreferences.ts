/**
 * @module
 * The view settings the core keeps for this device and the board store shows: the grid's style
 * (#149), whether the minimap shows (#133) and what the scroll wheel does (#2664). Each hook shows
 * the kept preference in the board store, and keeps the preference when the person or a command
 * changes it on the board, never echoing a change back to where it came from.
 */
import { useEffect, useRef } from "react";
import { APP_SNAPSHOT } from "@notorious/protocol";
import { type Bridge, unlessCoreFailed } from "./bridge.ts";
import { applyGridPreference, followGrid } from "./gridPreference.ts";
import { applyMinimapPreference, followMinimap } from "./minimapPreference.ts";
import { connectWheelWriter } from "./wheelPreference.ts";
import { useAppStore } from "./store/appStore.ts";

/**
 * Draws the grid as this device's preference says, and keeps the preference when the person
 * changes it (#149).
 */
export function useGridPreference(bridge: Bridge, kept: unknown): void {
  useEffect(() => applyGridPreference(kept), [kept]);
  const keptNow = useRef(kept);
  keptNow.current = kept;
  useEffect(
    () =>
      followGrid(
        () => keptNow.current,
        (value) =>
          void bridge.command("app.preference.set", { name: "grid", value }, APP_SNAPSHOT)
            .then(
              (snapshot) => useAppStore.getState().setApp(snapshot),
              (error) => unlessCoreFailed(error, undefined),
            ),
      ),
    [bridge],
  );
}

/**
 * Shows the minimap as this device's preference says, and keeps the preference when the person
 * shows or hides it (#133).
 */
export function useMinimapPreference(bridge: Bridge, kept: unknown): void {
  useEffect(() => applyMinimapPreference(kept), [kept]);
  const keptNow = useRef(kept);
  keptNow.current = kept;
  useEffect(
    () =>
      followMinimap(
        () => keptNow.current,
        (value) =>
          void bridge.command("app.preference.set", { name: "minimap", value }, APP_SNAPSHOT)
            .then(
              (snapshot) => useAppStore.getState().setApp(snapshot),
              (error) => unlessCoreFailed(error, undefined),
            ),
      ),
    [bridge],
  );
}

/**
 * Connects the writer that keeps this device's wheel choice in the core, for `app.view.wheel` and
 * the zoom menu (#2664). The board reads the kept choice with the other board preferences.
 */
export function useWheelWriter(bridge: Bridge): void {
  useEffect(() => {
    connectWheelWriter((value) =>
      void bridge.command("app.preference.set", { name: "wheel", value }, APP_SNAPSHOT)
        .then(
          (snapshot) => useAppStore.getState().setApp(snapshot),
          (error) => unlessCoreFailed(error, undefined),
        )
    );
    return () => connectWheelWriter(null);
  }, [bridge]);
}
