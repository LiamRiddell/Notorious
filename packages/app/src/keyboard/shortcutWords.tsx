/**
 * @module
 * What Settings, Keyboard needs besides the key map to word its shortcut list. The tool rows are
 * named by words of the board's slices (ADR-0275), which a session that opens Settings before any
 * board has not brought in, so the list waits for them or it shows their ids. The list is also
 * made again when a plugin is switched, so a tool that is off drops out of it.
 */
import { type ReactNode, useMemo } from "react";
import { useTranslate } from "../language.ts";
import { usePagePluginVersion } from "../pagePlugins.ts";
import { WithMessages } from "../withMessages.tsx";
import { type ShortcutGroup, shortcutGroups } from "./shortcutGroups.ts";

/**
 * Draws `children` once the words of the tool rows have arrived.
 */
export function WithToolWords(props: { readonly children: ReactNode }): ReactNode {
  return (
    <WithMessages slice="boardPanels">
      <WithMessages slice="blockViews">{props.children}</WithMessages>
    </WithMessages>
  );
}

/**
 * The shortcut groups Settings shows, made again when the language or a plugin changes.
 */
export function useShortcutGroups(): readonly ShortcutGroup[] {
  const translate = useTranslate();
  const pluginVersion = usePagePluginVersion();
  return useMemo(() => shortcutGroups(), [translate, pluginVersion]);
}
