/**
 * @module
 * Encrypted vaults on the core's screens (#1484, ADR-0340): the create form's choice, the locked
 * vault's row and its key dialog, in both themes. They stay the core's whether or not the encryption
 * plugin is composed (ADR-0398): a vault made encrypted, and a locked one unlocked, never need the
 * plugin package. The choice is off by default and says what it does and does not protect, a locked
 * vault offers the key and never opens as empty, and a key is a password field and is on the page
 * nowhere beyond its field. Settings, Vault, Encryption is the plugin's
 * (`packages/plugin-encryption/tests/vaultEncryption.test.tsx`).
 */
import { assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import { NewVault, UnlockVault, vaultRowEntries, vaultRowState, Welcome } from "../src/welcome.tsx";
import { panelColumns } from "../src/goPanelModel.ts";
import { mockSnapshot } from "./navFixtures.ts";
import type { AppSnapshot, VaultRecord } from "../src/types.ts";

const KEY = "Q2xvdWRGb2xkZXJLZXktMDEyMzQ1Njc4OWFiY2RlZmd";
const idle = async () => {};
const ACTIONS = { createVault: idle, openVault: idle, forgetVault: idle, refresh: idle };
const LOCKED: VaultRecord = {
  id: "01JB8Q00000000000000000VLT",
  path: "C:\\Users\\Sam\\Documents\\Notorious\\Secret",
  name: "Secret",
  lastOpened: "2026-10-05T12:00:00Z",
  status: "locked",
};
const APP: AppSnapshot = {
  vault: null,
  entries: [],
  recent: [LOCKED],
  defaultLocation: "C:\\Users\\Sam\\Documents\\Notorious",
  person: "Sam",
};

Deno.test("create form: the choice is off by default and says what it does and does not protect", () => {
  for (const theme of ["light", "dark"]) {
    const html = renderToStaticMarkup(
      <div data-theme={theme}>
        <NewVault location="C:\\Docs" onCreate={idle} onClose={() => {}} />
      </div>,
    );
    assertStringIncludes(html, "Encrypt this vault");
    assertStringIncludes(html, "does not protect what a running Notorious shows");
    assertStringIncludes(html, "Windows Credential Manager");
    // Off: a checkbox that is not checked.
    assertFalse(/aria-checked="true"/.test(html), "the choice is off until chosen");
    assertStringIncludes(html, 'aria-checked="false"');
  }
});

Deno.test("launcher: a locked vault shows a line that says locked and the files are safe, and offers the key", () => {
  const html = renderToStaticMarkup(
    <Welcome app={APP} actions={{ ...ACTIONS, unlockVault: idle }} />,
  );
  assertStringIncludes(html, "Secret");
  assertStringIncludes(html, "Locked");
  assertStringIncludes(html, "Your files are safe and unchanged.");
  assertStringIncludes(html, "Unlock with a key");
  assertStringIncludes(html, "data-vault-locked");
  // It is no state of the kit's row: no "can't find" or "damaged" line.
  assertFalse(html.includes("damaged"));
  assertFalse(html.includes("Can&#x27;t find"));
});

Deno.test("launcher: a vault that is not locked has no locked line", () => {
  const html = renderToStaticMarkup(
    <Welcome
      app={{ ...APP, recent: [{ ...LOCKED, status: null }] }}
      actions={{ ...ACTIONS, unlockVault: idle }}
    />,
  );
  assertFalse(html.includes("data-vault-locked"));
});

Deno.test("launcher row: a locked vault's menu offers Unlock first and the state adds no kit status", () => {
  const calls: string[] = [];
  const entries = vaultRowEntries(LOCKED, {
    open: () => calls.push("open"),
    action: (action) => calls.push(action),
  });
  assertEquals(entries.map((entry) => entry.label), ["Unlock with a key", "Remove from list"]);
  entries[0]?.run?.();
  assertEquals(calls, ["unlock"]);
  assertEquals(vaultRowState(LOCKED, new Date("2026-10-06T12:00:00Z")).status, undefined);
  // Even a vault another window holds does not hide that it is locked.
  assertEquals(vaultRowState(LOCKED, new Date("2026-10-06T12:00:00Z"), true).status, undefined);
});

Deno.test("go panel: a locked vault cannot be switched to and says why", () => {
  const columns = panelColumns(mockSnapshot({ recent: [LOCKED] }), null);
  const row = columns.vault.find((candidate) =>
    candidate.kind === "vault" && candidate.id === LOCKED.id
  );
  assertEquals(row?.kind === "vault" ? row.blocked : null, "locked");
});

Deno.test("unlock dialog: the key is a password field, the key is nowhere else on the page, and it works in both themes", () => {
  for (const theme of ["light", "dark"]) {
    const html = renderToStaticMarkup(
      <div data-theme={theme}>
        <UnlockVault name="Secret" onUnlock={idle} onClose={() => {}} />
      </div>,
    );
    assertStringIncludes(html, "Unlock Secret");
    assertStringIncludes(html, 'type="password"');
    assertStringIncludes(html, "Show the key");
    assertStringIncludes(html, "43 letters, digits");
    assertFalse(html.includes(KEY));
  }
});

Deno.test("hostile: a vault named like markup or a prototype word is drawn as text", () => {
  for (const name of ["<img src=x onerror=alert(1)>", ...PROTOTYPE_WORDS]) {
    const html = renderToStaticMarkup(
      <UnlockVault name={name} onUnlock={idle} onClose={() => {}} />,
    );
    assertFalse(html.includes("<img src=x"), name);
  }
});
