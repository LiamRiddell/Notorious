/**
 * @module
 * What the sync plugin hands the page (ADR-0383): its commands are the storage commands alone, all
 * app commands the person runs; Settings, Storage draws the open vault's backends with buttons only
 * where the app can run its commands, each action running its one registered command with a
 * credential in `app.storage.add` alone; and the Storage row under This vault shows once the vault
 * has a backend. Hostile: an answer that is not a key, and a core that refuses, are said, never
 * swallowed.
 */
import "#every-plugin-model";
import "#plugin-words";
import {
  assert,
  assertEquals,
  assertFalse,
  assertRejects,
  assertStringIncludes,
} from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { pluginOfCommand } from "@notorious/plugins";
import type { AppCommandPort, AppSnapshot } from "@notorious/app/plugin";
import type { StorageView } from "@notorious/protocol";
import { check } from "@notorious/validation";
import { SYNC_PAGE } from "../module.ts";
import { SYNC_APP_COMMANDS, SYNC_COMMANDS } from "../commands.ts";
import { STORAGE_ROW, storageActions, StorageSettings } from "../src/syncViews.tsx";

const SECRET = "SECRETKEY-0123456789";
const STORAGE: StorageView = {
  available: true,
  keyKept: true,
  backends: [{
    id: "01JB8Q00000000000000000ST1",
    kind: "s3",
    endpoint: "https://s3.eu-west-1.amazonaws.com",
    region: "eu-west-1",
    bucket: "team-notes",
    paused: false,
    status: { state: "synced", reason: null, at: "2026-11-03T10:00:00.000Z" },
  }],
};

/**
 * An app snapshot with a vault open and `storage` as given.
 */
function appWith(storage: StorageView | null): AppSnapshot {
  return {
    vault: { id: "01JB8Q00000000000000000VA1", name: "My vault", path: "C:\\Vaults\\My vault" },
    entries: [],
    recent: [],
    defaultLocation: "C:\\Vaults",
    person: "Sam",
    preferences: { launch: "last", theme: "system" },
    agentEndpoint: null,
    version: "0.10.0",
    storage,
  };
}

/**
 * A port that records every command it runs and answers `ask` with `answer`, read through the
 * schema it is given, as the bridge does.
 */
function recordingPort(answer: unknown = { key: "A".repeat(43) }) {
  const ran: { command: string; input: Readonly<Record<string, unknown>> }[] = [];
  const port: AppCommandPort = {
    run: (command, input) => {
      ran.push({ command, input });
      return Promise.resolve();
    },
    ask: (command, input, schema) => {
      ran.push({ command, input });
      const read = check(schema, answer);
      return read.ok ? Promise.resolve(read.value) : Promise.reject(read.problem);
    },
  };
  return { port, ran };
}

Deno.test("sync commands: the five storage commands, each the sync plugin's and the person's alone", () => {
  assertEquals(SYNC_COMMANDS.plugin, "sync");
  assertEquals(SYNC_APP_COMMANDS.map((command) => command.name), [
    "app.storage.add",
    "app.storage.test",
    "app.storage.pause",
    "app.storage.remove",
    "app.storage.key.show",
  ]);
  for (const command of SYNC_APP_COMMANDS) {
    assertEquals(command.kind, "app", command.name);
    assertEquals(pluginOfCommand(command.name), "sync", command.name);
  }
  assertEquals(SYNC_PAGE.commands, SYNC_COMMANDS);
  assertEquals(SYNC_PAGE.settingsViews?.storage, StorageSettings);
  assertEquals(SYNC_PAGE.vaultSidebarRows, [STORAGE_ROW]);
});

Deno.test("sync commands: hostile: a backend id that is no id and a pause that is no choice are refused", () => {
  const pause = SYNC_APP_COMMANDS.find((command) => command.name === "app.storage.pause");
  assert(pause !== undefined);
  for (const backend of ["", "../x", "__proto__", "x".repeat(100), "\u0430bc"]) {
    assertFalse(check(pause.input, { backend, paused: true }).ok, backend);
  }
  assertFalse(check(pause.input, { backend: "01JB8Q00000000000000000ST1", paused: "yes" }).ok);
});

Deno.test("storage actions: each runs its one command, the credentials in add alone", async () => {
  const { port, ran } = recordingPort();
  const actions = storageActions(port);
  const backend = "01JB8Q00000000000000000ST1";
  await actions.addBackend({
    kind: "s3",
    endpoint: "https://s3.eu-west-1.amazonaws.com",
    region: "eu-west-1",
    bucket: "team-notes",
    user: "AKIAEXAMPLE",
    secret: SECRET,
  });
  await actions.testBackend(backend);
  await actions.pauseBackend(backend, true);
  await actions.removeBackend(backend);
  assertEquals(await actions.showSyncKey(), "A".repeat(43));
  assertEquals(ran.map((one) => one.command), [
    "app.storage.add",
    "app.storage.test",
    "app.storage.pause",
    "app.storage.remove",
    "app.storage.key.show",
  ]);
  assertEquals(ran[2]?.input, { backend, paused: true });
  const withSecret = ran.filter((one) => JSON.stringify(one.input).includes(SECRET));
  assertEquals(withSecret.map((one) => one.command), ["app.storage.add"]);
});

Deno.test("storage actions: hostile: an answer that is not a key and a refusal reach the caller", async () => {
  const { port } = recordingPort({ key: 42 });
  await assertRejects(() => storageActions(port).showSyncKey());
  const refusing: AppCommandPort = {
    run: () => Promise.reject(new Error("refused")),
    ask: () => Promise.reject(new Error("refused")),
  };
  await assertRejects(() => storageActions(refusing).testBackend("01JB8Q00000000000000000ST1"));
});

Deno.test("Storage settings: buttons only where the app can run the commands", () => {
  const { port } = recordingPort();
  const html = renderToStaticMarkup(<StorageSettings app={appWith(STORAGE)} commands={port} />);
  assertStringIncludes(html, "team-notes");
  assertStringIncludes(html, "Add backend");
  const bare = renderToStaticMarkup(<StorageSettings app={appWith(STORAGE)} />);
  assertStringIncludes(bare, "team-notes");
  assertFalse(bare.includes("Add backend"));
  assertFalse(html.includes(SECRET));
});

Deno.test("Storage row: shown once the vault has a backend, and never for a vault with none", () => {
  assert(STORAGE_ROW.shows(appWith(STORAGE)));
  assertFalse(STORAGE_ROW.shows(appWith(null)));
  assertFalse(STORAGE_ROW.shows(appWith({ ...STORAGE, backends: [] })));
  const Row = STORAGE_ROW.Row;
  assertStringIncludes(renderToStaticMarkup(<Row app={appWith(STORAGE)} />), "data-storage-state");
  assertEquals(renderToStaticMarkup(<Row app={appWith(null)} />), "");
});
