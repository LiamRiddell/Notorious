/**
 * @module
 * The parts a plugin draws on the app's own screens (ADR-0383): Settings lists the Storage section
 * only while a plugin that draws it is on, draws that plugin's view with the app and the command
 * port, and shows Labs in its place once the plugin is off; the vault's sidebar draws a plugin's
 * rows only while it is on and only when a row has something to show. A stand-in for the sync
 * plugin is composed here, since no app test imports a plugin package. Hostile: a row that says it
 * has nothing to show leaves the group as it was, and composing the plugin twice draws it once.
 * Encryption in Settings, Vault is drawn the same way, by a stand-in for the encryption plugin
 * (ADR-0398), only with a vault open and only while that plugin is on.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NO_AGENT_KEYS } from "../src/agentKeyActions.ts";
import { translate } from "../src/language.ts";
import { PAGE_PLUGINS } from "../src/pagePlugins.ts";
import type { AppCommandPort, SettingsViewProps } from "../src/plugins/appViews.ts";
import { composePage } from "../src/plugins/pageComposition.ts";
import { PluginVaultRows, useVaultRows } from "../src/plugins/pluginAppViews.tsx";
import { SettingsScreen } from "../src/settingsScreen.tsx";
import type { AppSnapshot } from "../src/types.ts";

const APP: AppSnapshot = {
  vault: { id: "01JB8Q00000000000000000VLT", name: "My vault", path: "C:\\Vaults\\My vault" },
  entries: [],
  recent: [],
  defaultLocation: "C:\\Vaults",
  person: "Sam",
  preferences: { launch: "last", theme: "system" },
  agentEndpoint: null,
  version: "0.3.0",
};

const PORT: AppCommandPort = {
  run: () => Promise.resolve(),
  ask: () => Promise.reject(new TypeError("not asked here")),
};

const ACTIONS = {
  setPreference: () => {},
  agentKeys: NO_AGENT_KEYS,
  forgetVault: () => {},
  setRetention: () => Promise.resolve(),
  choose: () => {},
  back: () => {},
  commands: PORT,
};

/**
 * The stand-in's Storage page: says the vault it was given and whether it has a port.
 */
function StandInStorage(props: SettingsViewProps): ReactNode {
  return <i data-probe={`${props.app.vault?.name} ${props.commands === PORT}`} />;
}

/**
 * The encryption stand-in's section in Settings, Vault.
 */
function StandInEncryption(props: SettingsViewProps): ReactNode {
  return <i data-encryption-probe={`${props.app.vault?.name} ${props.commands === PORT}`} />;
}

/**
 * The stand-in's row: shown only for a vault named "My vault".
 */
const ROW = {
  shows: (app: AppSnapshot) => app.vault?.name === "My vault",
  Row: (props: { readonly app: AppSnapshot; readonly open?: () => void }) => (
    <i data-row={`${props.app.vault?.name} ${props.open !== undefined}`} />
  ),
};

composePage([{
  plugin: "sync",
  commands: { plugin: "sync", commands: [] },
  settingsViews: { storage: StandInStorage },
  vaultSidebarRows: [ROW],
}, {
  plugin: "encryption",
  commands: { plugin: "encryption", commands: [] },
  settingsViews: { encryption: StandInEncryption },
}]);

/**
 * Whether the composed rows show for `app`, drawn as text.
 */
function Shown(props: { readonly app: AppSnapshot }): ReactNode {
  return useVaultRows(props.app).length > 0 ? "shown" : "hidden";
}

const settings = (section: "storage" | "general" | "vault", app = APP) =>
  renderToStaticMarkup(<SettingsScreen app={app} section={section} actions={ACTIONS} />);

Deno.test("app views: Storage is listed and drawn by its plugin, with the app and the port", () => {
  PAGE_PLUGINS.set("sync", true);
  const html = settings("storage");
  assertStringIncludes(html, translate("settings.section.storage"));
  assertStringIncludes(html, 'data-probe="My vault true"');
  // With no vault open the page says so and draws no view.
  const none = settings("storage", { ...APP, vault: null });
  assertStringIncludes(none, "Open a vault to copy it to storage you bring.");
  assertFalse(none.includes("data-probe"));
});

Deno.test("app views: with the plugin off Storage is not listed and its page is Labs", () => {
  PAGE_PLUGINS.set("sync", false);
  const general = settings("general");
  assertFalse(general.includes(translate("settings.section.storage")));
  const storage = settings("storage");
  assertFalse(storage.includes("data-probe"));
  assertStringIncludes(storage, translate("settings.section.labs"));
  PAGE_PLUGINS.set("sync", true);
});

Deno.test("app views: the navigation panel's foot rows draw while the plugin is on and only when they show", () => {
  PAGE_PLUGINS.set("sync", true);
  assertEquals(renderToStaticMarkup(<Shown app={APP} />), "shown");
  const open = () => {};
  assertStringIncludes(
    renderToStaticMarkup(<PluginVaultRows app={APP} open={open} />),
    'data-row="My vault true"',
  );
  assertStringIncludes(
    renderToStaticMarkup(<PluginVaultRows app={APP} open={undefined} />),
    'data-row="My vault false"',
  );
  // Hostile: a row with nothing to show is left out.
  const other: AppSnapshot = {
    ...APP,
    vault: { id: "01JB8Q00000000000000000VLU", name: "x", path: "C:/x" },
  };
  assertEquals(renderToStaticMarkup(<Shown app={other} />), "hidden");
  // The navigation panel's foot draws nothing for a row that has nothing to show.
  assertEquals(renderToStaticMarkup(<PluginVaultRows app={other} open={open} />), "");
  PAGE_PLUGINS.set("sync", false);
  assertEquals(renderToStaticMarkup(<Shown app={APP} />), "hidden");
  assertEquals(renderToStaticMarkup(<PluginVaultRows app={APP} open={open} />), "");
  PAGE_PLUGINS.set("sync", true);
});

Deno.test("app views: Encryption is drawn in Settings, Vault by its plugin while it is on, and never with no vault", () => {
  PAGE_PLUGINS.set("encryption", true);
  assertStringIncludes(settings("vault"), 'data-encryption-probe="My vault true"');
  assertFalse(settings("vault", { ...APP, vault: null }).includes("data-encryption-probe"));
  PAGE_PLUGINS.set("encryption", false);
  const off = settings("vault");
  assertFalse(off.includes("data-encryption-probe"));
  // The rest of the vault's page is the core's and is drawn whatever the switch.
  assertStringIncludes(off, translate("settings.vault.name"));
  PAGE_PLUGINS.set("encryption", true);
});

Deno.test("app views: hostile: the plugin composed again draws its page once", () => {
  const again = composePage([{
    plugin: "sync",
    commands: { plugin: "sync", commands: [] },
    settingsViews: { storage: StandInStorage },
  }]);
  assertEquals(again.repeated, ["sync"]);
  PAGE_PLUGINS.set("sync", true);
  assert(settings("storage").split("data-probe").length === 2);
});
