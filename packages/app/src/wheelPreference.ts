/**
 * @module
 * What a mouse wheel does is this device's `wheel` preference (#2664, design specification 4.18.7):
 * Pans the board, the default, or Zooms the board. The core keeps it like the theme, so the next
 * start and every board open with it as the person left it, and the board reads it with the other
 * board preferences (`boardPreferences.ts`). The command `app.view.wheel` sets it through the
 * writer the app connects here, which asks the core to keep it. A kept value that is neither
 * choice reads as Pans.
 */

/**
 * The wheel's two choices.
 */
export type WheelPreference = "pans" | "zooms";

/**
 * The choice a kept preference holds: `zooms` when it says so, else `pans`.
 */
export function keptWheelChoice(kept: unknown): WheelPreference {
  return kept === "zooms" ? "zooms" : "pans";
}

/**
 * What keeps a choice in the core: connected by the app, absent before it is.
 */
let writer: ((choice: WheelPreference) => void) | null = null;

/**
 * Connects the writer that keeps the choice in the core; the previous one is replaced, and null
 * disconnects it.
 */
export function connectWheelWriter(write: ((choice: WheelPreference) => void) | null): void {
  writer = write;
}

/**
 * Keeps `choice` as the device's wheel preference. Anything but the two choices is ignored, and
 * so is a choice made before the app has connected its writer.
 */
export function setWheelPreference(choice: unknown): void {
  if (choice !== "pans" && choice !== "zooms") return;
  writer?.(choice);
}
