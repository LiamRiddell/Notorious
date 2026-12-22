/**
 * @module
 * Settings, Labs (ADR-0357): the optional plugins the public build ships, each with a switch and each
 * on until the person turns it off (ADR-0424), and
 * the core plugins that are always on listed apart with no switch. A switch applies at once
 * through the registered command `app.plugin.set`; the screen reads the plugins from the app
 * snapshot, so it is whatever the core says, and a plugin an older core does not know reads as
 * its default. A plugin a developer's `NOTORIOUS_PLUGINS` sets shows locked, with why, and a
 * plugin whose dependency is off shows off, with the dependency named. A plugin something open
 * needs on (encryption while an encrypted vault is open, ADR-0362) shows locked on, with why. A
 * plugin the core holds back as unreleased (ADR-0403) is not listed at all, and a group left with
 * no plugin is not drawn.
 */
import type { ReactNode } from "react";
import { Nui } from "@notorious/ui/kit";
import type { PluginsView } from "@notorious/protocol";
import { PLUGIN_GROUPS, type PluginGroup, type PluginManifest, PLUGINS } from "@notorious/plugins";
import { useTranslate } from "./language.ts";
import { LABS_PLUGINS } from "./labsPlugins.ts";
import type { MessageId } from "./messages/english.ts";

/**
 * What a switch asks: a plugin by its id, on, off, or back to the build's own choice.
 */
export type SetPlugin = (id: string, value: "on" | "off" | "default") => void;

/**
 * What Labs is given.
 */
export interface LabsProps {
  /**
   * The plugins in effect, from the app snapshot; absent from an older core, which has every
   * feature on.
   */
  readonly plugins: PluginsView | undefined;
  readonly setPlugin: SetPlugin;
}

/**
 * The messages that title each group of optional plugins.
 */
const GROUP_TITLES: Readonly<Record<Exclude<PluginGroup, "core">, MessageId>> = {
  blocks: "settings.labs.group.blocks",
  board: "settings.labs.group.board",
  together: "settings.labs.group.together",
  intelligence: "settings.labs.group.intelligence",
  data: "settings.labs.group.data",
};

/**
 * Whether a plugin is on in the snapshot: what it says, or the plugin's own default when the
 * snapshot is from an older core or does not name it.
 */
export function pluginIsOn(plugins: PluginsView | undefined, plugin: PluginManifest): boolean {
  if (plugin.core) return true;
  return plugins?.enabled[plugin.id] ?? plugin.defaultOn;
}

/**
 * Whether Labs lists a plugin: every optional plugin but the unreleased ones the snapshot says the
 * core holds back (ADR-0403).
 */
export function listedInLabs(plugins: PluginsView | undefined, plugin: PluginManifest): boolean {
  return !plugin.core && plugins?.unreleased?.includes(plugin.id) !== true;
}

/**
 * The plugin a switched-off plugin is waiting for, when its own switch is on but a plugin it
 * depends on is off; undefined otherwise.
 */
function missingNeed(plugins: PluginsView | undefined, plugin: PluginManifest): string | undefined {
  return plugin.dependsOn.find((need) => {
    const needed = PLUGINS.find((candidate) => candidate.id === need);
    return needed !== undefined && !pluginIsOn(plugins, needed);
  });
}

/**
 * One optional plugin: its switch, what it adds, and why it cannot be changed or is waiting.
 */
function PluginRow(props: LabsProps & { readonly plugin: PluginManifest }): ReactNode {
  const translate = useTranslate();
  const { plugin, plugins } = props;
  const words = LABS_PLUGINS[plugin.id];
  const on = pluginIsOn(plugins, plugin);
  const pinned = plugins?.pinned.includes(plugin.id) === true;
  const required = plugins?.required?.includes(plugin.id) === true;
  const need = missingNeed(plugins, plugin);
  const needed = PLUGINS.find((candidate) => candidate.id === need);
  const notes = [
    required ? translate("settings.labs.required") : null,
    pinned && !required ? translate("settings.labs.pinned") : null,
    needed === undefined
      ? null
      : translate("settings.labs.needs", { plugin: translate(LABS_PLUGINS[needed.id].title) }),
  ].filter((note) => note !== null);
  const title = translate(words.title);
  return (
    <Nui.Field
      label={title}
      orientation="horizontal"
      description={[translate(words.description), ...notes].join(" ")}
    >
      <Nui.Switch
        checked={on || required}
        disabled={pinned || required}
        onCheckedChange={(checked) => props.setPlugin(plugin.id, checked ? "on" : "off")}
      >
        {title}
      </Nui.Switch>
    </Nui.Field>
  );
}

/**
 * The core plugins, which have no switch, as a plain list.
 */
function CorePlugins(): ReactNode {
  const translate = useTranslate();
  return (
    <Nui.Section
      collapsible={false}
      divider={false}
      title={translate("settings.labs.core.heading")}
    >
      <p className="nui-text-secondary">{translate("settings.labs.core.description")}</p>
      {PLUGINS.filter((plugin) => plugin.core).map((plugin) => (
        <Nui.PropertyRow
          key={plugin.id}
          label={translate(LABS_PLUGINS[plugin.id].title)}
          value={translate(LABS_PLUGINS[plugin.id].description)}
        />
      ))}
    </Nui.Section>
  );
}

/**
 * Settings, Labs: the optional plugins by group, each a switch, and the core plugins below.
 */
export function Labs(props: LabsProps): ReactNode {
  const translate = useTranslate();
  return (
    <>
      {PLUGIN_GROUPS.filter((group) => group !== "core").map((group) => {
        const listed = PLUGINS.filter((plugin) =>
          plugin.group === group && listedInLabs(props.plugins, plugin)
        );
        if (listed.length === 0) return null;
        return (
          <Nui.Section
            key={group}
            collapsible={false}
            divider={false}
            title={translate(GROUP_TITLES[group])}
          >
            {listed.map((plugin) => <PluginRow key={plugin.id} {...props} plugin={plugin} />)}
          </Nui.Section>
        );
      })}
      <CorePlugins />
    </>
  );
}
