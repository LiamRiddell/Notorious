/**
 * @module
 * Settings, Vault, Encryption (#1484, ADR-0340), the encryption plugin's (ADR-0398), in each state
 * and in both themes: a plain vault offers Encrypt and says what it does and does not protect, a
 * vault that syncs says to remove the backend first, sealing shows its progress, the stopped state
 * says the work is safe, a sealed vault shows the key only on Show the key, and a vault name is drawn
 * as text, never markup. The create form, the locked vault's row and the unlock dialog are the
 * core's (`packages/app/tests/encryptedVaults.test.tsx`).
 */
import "#plugin-words";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { EncryptionView } from "@notorious/protocol";
import { EncryptVaultConfirm, VaultEncryption, VaultKeyShown } from "../src/vaultEncryption.tsx";

const KEY = "Q2xvdWRGb2xkZXJLZXktMDEyMzQ1Njc4OWFiY2RlZmd";
const idle = async () => {};
const PLAIN: EncryptionView = { state: "plain", done: 0, total: 0, running: false, failed: false };
const RUNNING: EncryptionView = {
  state: "converting",
  done: 40,
  total: 120,
  running: true,
  failed: false,
};
const STOPPED: EncryptionView = { ...RUNNING, running: false, failed: true };
const SEALED: EncryptionView = {
  state: "encrypted",
  done: 0,
  total: 0,
  running: false,
  failed: false,
};
const SETTINGS_ACTIONS = { encrypt: idle, showKey: () => Promise.resolve(KEY) };

Deno.test("settings: a plain vault offers Encrypt and says what it protects; a vault that syncs says to remove the backend first", () => {
  for (const theme of ["light", "dark"]) {
    const html = renderToStaticMarkup(
      <div data-theme={theme}>
        <VaultEncryption
          encryption={PLAIN}
          vault="My vault"
          syncs={false}
          actions={SETTINGS_ACTIONS}
        />
      </div>,
    );
    assertStringIncludes(html, "Encryption");
    assertStringIncludes(html, "Encrypt this vault");
    assertStringIncludes(html, "does not protect what a running Notorious shows");
    assertFalse(html.includes("Show the key"));
  }
  const syncing = renderToStaticMarkup(
    <VaultEncryption encryption={PLAIN} vault="My vault" syncs actions={SETTINGS_ACTIONS} />,
  );
  assertStringIncludes(syncing, "syncs to a storage backend");
  assertFalse(syncing.includes(">Encrypt this vault<"), "there is no button to press");
});

Deno.test("settings: progress while sealing, the stopped line with its Carry on, and the sealed state with the key", () => {
  const running = renderToStaticMarkup(
    <VaultEncryption
      encryption={RUNNING}
      vault="My vault"
      syncs={false}
      actions={SETTINGS_ACTIONS}
    />,
  );
  assertStringIncludes(running, "Encrypting. Your work is safe");
  assertStringIncludes(running, "40 of 120 files");
  assertStringIncludes(running, 'role="progressbar"');
  assertFalse(running.includes("Carry on"), "nothing to carry on while it runs");
  const stopped = renderToStaticMarkup(
    <VaultEncryption
      encryption={STOPPED}
      vault="My vault"
      syncs={false}
      actions={SETTINGS_ACTIONS}
    />,
  );
  assertStringIncludes(stopped, "Encrypting stopped. Your work is safe");
  assertStringIncludes(stopped, "Carry on");
  assertStringIncludes(stopped, "Show the key");
  const sealed = renderToStaticMarkup(
    <VaultEncryption
      encryption={SEALED}
      vault="My vault"
      syncs={false}
      actions={SETTINGS_ACTIONS}
    />,
  );
  assertStringIncludes(sealed, "This vault is encrypted");
  assertStringIncludes(sealed, "Show the key");
  assertFalse(sealed.includes("Encrypt this vault"));
});

Deno.test("settings: with no actions the state is shown and no button; with no vault or an older core, nothing", () => {
  const readOnly = renderToStaticMarkup(
    <VaultEncryption encryption={SEALED} vault="My vault" syncs={false} />,
  );
  assertStringIncludes(readOnly, "This vault is encrypted");
  assertFalse(readOnly.includes("<button"), "no button");
  for (const encryption of [null, undefined]) {
    assertEquals(
      renderToStaticMarkup(
        <VaultEncryption
          encryption={encryption}
          vault="x"
          syncs={false}
          actions={SETTINGS_ACTIONS}
        />,
      ),
      "",
    );
  }
});

Deno.test("settings: the confirmation says the work is safe first, then what sealing does and does not do, with Encrypt last", () => {
  const html = renderToStaticMarkup(
    <EncryptVaultConfirm name="My vault" onEncrypt={() => {}} onCancel={() => {}} />,
  );
  assertStringIncludes(html, "Encrypt My vault?");
  assertStringIncludes(html, "Your work is safe.");
  assertStringIncludes(html, "only then is the plain copy removed");
  assertStringIncludes(html, "Without it nobody can read the vault");
  assert(html.lastIndexOf("Encrypt<") > html.lastIndexOf("Cancel<"), "the primary is on the right");
});

Deno.test("settings: the key dialog shows the key to copy in a read only field", () => {
  const html = renderToStaticMarkup(
    <VaultKeyShown vault="My vault" vaultKey={KEY} onClose={() => {}} />,
  );
  assertStringIncludes(html, "Key for My vault");
  assertStringIncludes(html, KEY);
  assertStringIncludes(html, "readOnly");
  assertStringIncludes(html, "Keep it private");
});

Deno.test("hostile: a vault named like markup or a prototype word is drawn as text", () => {
  for (const name of ["<img src=x onerror=alert(1)>", ...PROTOTYPE_WORDS]) {
    const html = renderToStaticMarkup(
      <EncryptVaultConfirm name={name} onEncrypt={() => {}} onCancel={() => {}} />,
    );
    assertFalse(html.includes("<img src=x"), name);
  }
});
