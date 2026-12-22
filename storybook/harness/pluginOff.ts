/// <reference lib="dom" />
/**
 * @module
 * Turns one plugin off while a story is on screen, so the blocks of its kinds draw as the read
 * only placeholder a plugin that is off leaves (#1561, #3454). The plugin is turned back to what
 * it was when the story goes.
 */
import { useLayoutEffect } from "react";
import { PAGE_PLUGINS } from "../../packages/app/src/pagePlugins.ts";

/**
 * The part of the page's plugin host this harness uses, so a test can hand it a host of its own.
 */
export type PluginSwitch = Pick<typeof PAGE_PLUGINS, "isEnabled" | "set">;

/**
 * Turns the plugin `id` off on `host` and returns the function that puts it back to what it was.
 * An id the host does not know, or that is undefined, is refused by the host: nothing changes and
 * the returned function does nothing.
 *
 * @param host The plugin host to switch.
 * @param id The plugin to turn off.
 * @returns The function that restores the plugin; calling it twice is harmless.
 */
export function turnPluginOff(host: PluginSwitch, id: string | undefined): () => void {
  if (id === undefined || !host.isEnabled(id)) return () => {};
  host.set(id, false);
  let restored = false;
  return () => {
    if (restored) return;
    restored = true;
    host.set(id, true);
  };
}

/**
 * Turns the plugin `id` off while the story is on screen and back when it goes; nothing when `id`
 * is undefined (the host refuses an id it does not know). The change is made in a layout effect,
 * never during render, so rendering stays free of side effects.
 */
export function usePluginOff(id: string | undefined): void {
  useLayoutEffect(() => turnPluginOff(PAGE_PLUGINS, id), [id]);
}
