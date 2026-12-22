/**
 * @module
 * What the encryption plugin hands the page (ADR-0398): its one command, `app.vault.encrypt`, an
 * app command the person runs; Encryption in Settings, Vault, drawn from the app snapshot with
 * buttons only where the app can run its commands, each action running its one registered command;
 * and the key, which reaches the page only as the answer to Show the key and is in no markup before
 * it. Hostile: an answer that is not a key, a core that refuses, and a snapshot from an older core
 * are each said or drawn as nothing, never swallowed or drawn as a key.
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
import { PROTOTYPE_WORDS } from "#test-kit";
import { pluginOfCommand } from "@notorious/plugins";
import type { AppCommandPort, AppSnapshot } from "@notorious/app/plugin";
import type { EncryptionView } from "@notorious/protocol";
import { check } from "@notorious/validation";
import { ENCRYPTION_PAGE } from "../module.ts";
import { ENCRYPTION_APP_COMMANDS, ENCRYPTION_COMMANDS } from "../commands.ts";
import { encryptionActions, EncryptionSettings } from "../src/encryptionViews.tsx";

const KEY = "Q2xvdWRGb2xkZXJLZXktMDEyMzQ1Njc4OWFiY2RlZmd";
const SEALED: EncryptionView = {
  state: "encrypted",
  done: 0,
  total: 0,
  running: false,
  failed: false,
};
const PLAIN: EncryptionView = { ...SEALED, state: "plain" };

/**
 * An app snapshot with a vault open, its encryption as given and `backends` storage backends.
 */
function appWith(encryption: EncryptionView | null | undefined, backends = 0): AppSnapshot {
  const backend = {
    id: "01JB8Q00000000000000000ST1",
    kind: "s3",
    endpoint: "https://s3.eu-west-1.amazonaws.com",
    region: "eu-west-1",
    bucket: "team-notes",
    paused: false,
    status: { state: "synced", reason: null, at: "2026-11-03T10:00:00.000Z" },
  } as const;
  return {
    vault: { id: "01JB8Q00000000000000000VA1", name: "My vault", path: "C:\\Vaults\\My vault" },
    entries: [],
    recent: [],
    defaultLocation: "C:\\Vaults",
    person: "Sam",
    storage: { available: true, keyKept: true, backends: Array(backends).fill(backend) },
    ...(encryption === undefined ? {} : { encryption }),
  };
}

/**
 * A port that records every command it runs and answers `ask` with `answer`, read through the
 * schema it is given, as the bridge does.
 */
function recordingPort(answer: unknown = { key: KEY }) {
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

Deno.test("encryption command: one app command, the encryption plugin's and the person's alone", () => {
  assertEquals(ENCRYPTION_COMMANDS.plugin, "encryption");
  assertEquals(ENCRYPTION_APP_COMMANDS.map((command) => command.name), ["app.vault.encrypt"]);
  for (const command of ENCRYPTION_APP_COMMANDS) {
    assertEquals(command.kind, "app", command.name);
    assertEquals(pluginOfCommand(command.name), "encryption", command.name);
  }
  // Showing the key and unlocking are the core's, so a vault opens with no plugin package.
  assertEquals(pluginOfCommand("app.vault.key.show"), undefined);
  assertEquals(pluginOfCommand("app.vault.unlock"), undefined);
  assertEquals(ENCRYPTION_PAGE.commands, ENCRYPTION_COMMANDS);
  assertEquals(ENCRYPTION_PAGE.settingsViews?.encryption, EncryptionSettings);
  assertEquals(ENCRYPTION_PAGE.vaultSidebarRows, undefined);
});

Deno.test("encryption command: hostile: any input but none at all is refused", () => {
  const encrypt = ENCRYPTION_APP_COMMANDS[0];
  assert(encrypt !== undefined);
  assert(check(encrypt.input, {}).ok);
  for (const input of [null, "x", 42, [], { key: KEY }, { vault: "../x" }]) {
    assertFalse(check(encrypt.input, input).ok, JSON.stringify(input));
  }
  for (const word of PROTOTYPE_WORDS) {
    assertFalse(check(encrypt.input, JSON.parse(`{"${word}": 1}`)).ok, word);
  }
});

Deno.test("encryption actions: Encrypt runs the plugin's command with nothing, Show the key asks the core's", async () => {
  const { port, ran } = recordingPort();
  const actions = encryptionActions(port);
  await actions.encrypt();
  assertEquals(await actions.showKey(), KEY);
  assertEquals(ran, [
    { command: "app.vault.encrypt", input: {} },
    { command: "app.vault.key.show", input: {} },
  ]);
});

Deno.test("encryption actions: hostile: an answer that is not a key and a refusal reach the caller", async () => {
  for (const answer of [{ key: 42 }, { key: "short" }, { key: `${KEY.slice(0, 42)}а` }, {}, null]) {
    const { port } = recordingPort(answer);
    // The bridge's reading of the answer refuses it with the schema's problem.
    await assertRejects(() => encryptionActions(port).showKey(), JSON.stringify(answer));
  }
  const refusing: AppCommandPort = {
    run: () => Promise.reject(new Error("refused")),
    ask: () => Promise.reject(new Error("refused")),
  };
  await assertRejects(() => encryptionActions(refusing).encrypt());
  await assertRejects(() => encryptionActions(refusing).showKey());
});

Deno.test("Encryption settings: buttons only where the app can run them, and the key on the page nowhere", () => {
  const { port } = recordingPort();
  const plain = renderToStaticMarkup(<EncryptionSettings app={appWith(PLAIN)} commands={port} />);
  assertStringIncludes(plain, "Encrypt this vault");
  const sealed = renderToStaticMarkup(<EncryptionSettings app={appWith(SEALED)} commands={port} />);
  assertStringIncludes(sealed, "This vault is encrypted");
  assertStringIncludes(sealed, "Show the key");
  const bare = renderToStaticMarkup(<EncryptionSettings app={appWith(SEALED)} />);
  assertStringIncludes(bare, "This vault is encrypted");
  assertFalse(bare.includes("<button"));
  for (const html of [plain, sealed, bare]) assertFalse(html.includes(KEY));
});

Deno.test("Encryption settings: a vault that syncs says to remove the backend first, with no Encrypt", () => {
  const { port } = recordingPort();
  const html = renderToStaticMarkup(<EncryptionSettings app={appWith(PLAIN, 1)} commands={port} />);
  assertStringIncludes(html, "syncs to a storage backend");
  assertFalse(html.includes(">Encrypt this vault<"));
});

Deno.test("Encryption settings: hostile: no vault, an older core and a vault named like markup", () => {
  const { port } = recordingPort();
  for (const encryption of [null, undefined]) {
    assertEquals(
      renderToStaticMarkup(<EncryptionSettings app={appWith(encryption)} commands={port} />),
      "",
    );
  }
  const named = appWith(PLAIN);
  const html = renderToStaticMarkup(
    <EncryptionSettings
      app={{
        ...named,
        vault: { id: "01JB8Q00000000000000000VA1", name: "<img src=x>", path: "C:\\x" },
      }}
      commands={port}
    />,
  );
  assertFalse(html.includes("<img src=x>"));
});
