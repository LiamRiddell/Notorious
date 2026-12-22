/**
 * @module
 * The calm banner over the canvas when a plugin's data could not be brought forward (#1572,
 * ADR-0319, ADR-0358): a board left the plugin's data as it was, because a newer version of
 * Notorious wrote it, or because a step this build needs is missing or threw. It says first that
 * the work is safe, then what happened, by the plugin's display name from Labs, and what to do:
 * update Notorious for a newer version's data, and nothing for a step that failed, which is in the
 * local log. The person can close it; nothing about the board changes either way.
 *
 * The words come from the catalog by the error's code (`migration.plugin-left`), under its message
 * key (`errorMessageKey`, which writes the hyphenated word in camel case). The plugin's title is
 * Labs' own words, so the banner waits for the settings messages. A plugin the page has no row for
 * is never named: a hostile name never reaches the words.
 */
import { BannerSlot } from "./bannerSlot.tsx";
import { type ReactNode, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import { pluginOf } from "@notorious/plugins";
import type { PluginsView } from "@notorious/protocol";
import { useTranslate } from "./language.ts";
import { LABS_PLUGINS } from "./labsPlugins.ts";
import { WithMessages } from "./withMessages.tsx";
import { useAppStore } from "./store/appStore.ts";

/**
 * One plugin a board left as it was, as the app snapshot carries it.
 */
type PluginLeft = NonNullable<PluginsView["left"]>[number];

/**
 * The catalog's words for the error, each under `errorMessageKey("migration.plugin-left")` and a
 * part: the title, the line for a newer version's data and for a step that is missing or failed.
 */
export const PLUGIN_LEFT_WORDS = Object.freeze(
  {
    title: "error.migration.pluginLeft.title",
    newer: "error.migration.pluginLeft.newer",
    failed: "error.migration.pluginLeft.failed",
    close: "error.migration.pluginLeft.close",
  } as const,
);

/**
 * The plugins the banner names: those the page has a row for, each once, a newer version's first,
 * since only that one asks something of the person.
 */
export function namedLeft(left: readonly PluginLeft[] | undefined): PluginLeft[] {
  const known = (left ?? []).filter((entry) => pluginOf(entry.plugin) !== undefined);
  return [
    ...known.filter((entry) => entry.reason === "newer"),
    ...known.filter((entry) => entry.reason !== "newer"),
  ];
}

/**
 * The banner's words for `left`, once the settings messages are in.
 */
function LeftNotice(
  props: { readonly left: readonly PluginLeft[]; readonly onClose: () => void },
): ReactNode {
  const translate = useTranslate();
  const [first] = props.left;
  const owner = first === undefined ? undefined : pluginOf(first.plugin);
  if (first === undefined || owner === undefined) return null;
  const plugin = translate(LABS_PLUGINS[owner.id].title);
  const line = first.reason === "newer" ? PLUGIN_LEFT_WORDS.newer : PLUGIN_LEFT_WORDS.failed;
  return (
    <div data-plugin-left-banner={first.reason}>
      <Nui.Banner
        placement="canvas"
        tone="info"
        icon="puzzle"
        title={translate(PLUGIN_LEFT_WORDS.title)}
        description={translate(line, { plugin })}
        onDismiss={props.onClose}
        dismissLabel={translate(PLUGIN_LEFT_WORDS.close)}
      />
    </div>
  );
}

/**
 * The banner for the plugins the core says a board left as they were, centered at the top of the
 * canvas, or nothing when there are none or the person closed it.
 */
export function PluginLeftBanner(
  props: { readonly left?: readonly PluginLeft[] | undefined },
): ReactNode {
  const fromCore = useAppStore((state) => state.app?.plugins?.left);
  const [closed, setClosed] = useState(0);
  const left = namedLeft(props.left ?? fromCore);
  // Closing hides what is told now; a plugin told later shows again.
  if (left.length <= closed) return null;
  return (
    <BannerSlot name="plugin-left">
      <WithMessages slice="settings">
        <LeftNotice left={left.slice(closed)} onClose={() => setClosed(left.length)} />
      </WithMessages>
    </BannerSlot>
  );
}
