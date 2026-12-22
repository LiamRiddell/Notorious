/**
 * @module
 * The readers of the parts plugins draw on the app's own screens (ADR-0383): the Settings section a
 * shown plugin draws, and the rows shown plugins add to the navigation panel's foot (ADR-0565). Each
 * is drawn again as a plugin is turned on or off.
 */
import type { ReactNode } from "react";
import type { AppSnapshot } from "../types.ts";
import type { SettingsViews, VaultSidebarRow } from "./appViews.ts";
import { useShownPlugins } from "./pageComposition.ts";

/**
 * The view a shown plugin draws for Settings' `section`, or undefined while no plugin that draws
 * one is on.
 */
export function useSettingsView<Section extends keyof SettingsViews>(
  section: Section,
): SettingsViews[Section] | undefined {
  const plugins = useShownPlugins();
  return plugins.map((plugin) => plugin.settingsViews?.[section]).find((view) =>
    view !== undefined
  );
}

/**
 * The rows the shown plugins add to the navigation panel's foot that draw something for `app`, in
 * the order the plugins were composed.
 */
export function useVaultRows(app: AppSnapshot): readonly VaultSidebarRow[] {
  return useShownPlugins().flatMap((plugin) => plugin.vaultSidebarRows ?? [])
    .filter((row) => row.shows(app));
}

/**
 * The rows the shown plugins add to the navigation panel's foot, each given the app and what opens
 * its Settings section, when Settings can be opened. A row with nothing to show is left out.
 */
export function PluginVaultRows(
  props: { readonly app: AppSnapshot; readonly open: (() => void) | undefined },
): ReactNode {
  const rows = useVaultRows(props.app);
  return rows.map(({ Row }, at) => (
    <Row key={at} app={props.app} {...(props.open === undefined ? {} : { open: props.open })} />
  ));
}
