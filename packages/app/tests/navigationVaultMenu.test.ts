/**
 * The menu the navigation panel's vault name opens (ADR-0565): the vaults to show here, Open another
 * vault, Open in new window where a second window can open, Vault settings and Export vault. Each
 * row asks through a handler; names are text; a vault that will not open is dimmed.
 */
import { assert, assertEquals } from "@std/assert";
import { vaultRows } from "../src/goPanelModel.ts";
import type { NavSnapshot } from "../src/navModel.ts";
import { vaultMenuEntries, type VaultMenuHandlers } from "../src/navigationVaultMenu.ts";

const record = (id: string, name: string, status: "missing" | "damaged" | null = null) => ({
  id,
  name,
  path: `C:\Vaults\${name}`,
  lastOpened: "2026-10-06T09:00:00.000Z",
  status,
});

const SNAPSHOT: NavSnapshot = {
  entries: [],
  board: null,
  vault: { id: "a", name: "Research" },
  recent: [record("a", "Research"), record("b", "Personal"), record("c", "Gone", "missing")],
  elsewhere: [],
};

function handlers(log: string[]): VaultMenuHandlers {
  return {
    show: (id) => log.push(`show ${id}`),
    openVault: () => log.push("open"),
    openInWindow: (id) => log.push(`window ${id}`),
    settings: () => log.push("settings"),
    exportVault: () => log.push("export"),
  };
}

Deno.test("vault menu: the vaults, then Open another vault, Open in new window, Settings and Export", () => {
  const log: string[] = [];
  const entries = vaultMenuEntries(vaultRows(SNAPSHOT), true, true, handlers(log));
  assertEquals(entries.map((entry) => entry.label), [
    "Research",
    "Personal",
    "Gone",
    "Open another vault…",
    "Open in new window",
    "",
    "Vault settings",
    "Export vault",
  ]);
  // The vault shown and the one that will not open are dimmed; the other can be chosen.
  assertEquals(entries.slice(0, 3).map((entry) => entry.disabled), [true, false, true]);
  entries[1]?.run?.();
  entries[3]?.run?.();
  entries[4]?.items?.[0]?.run?.();
  entries[6]?.run?.();
  entries[7]?.run?.();
  assertEquals(log, ["show b", "open", "window b", "settings", "export"]);
});

Deno.test("vault menu: no window to open, no vaults and no vault at all still give the fixed rows", () => {
  const log: string[] = [];
  const noWindow = vaultMenuEntries(vaultRows(SNAPSHOT), false, true, handlers(log));
  assert(!noWindow.some((entry) => entry.label === "Open in new window"));
  const none = vaultMenuEntries(
    vaultRows({ ...SNAPSHOT, vault: null, recent: [] }),
    true,
    true,
    handlers(log),
  );
  assertEquals(none.map((entry) => entry.label), [
    "Open another vault…",
    "",
    "Vault settings",
    "Export vault",
  ]);
});

Deno.test("vault menu: hostile vault names are plain labels and a held vault says so", () => {
  const names = ["__proto__", "<img src=x onerror=alert(1)>", "‮evil", "x".repeat(5_000)];
  const recent = names.map((name, at) => record(`v${at}`, name));
  const snapshot: NavSnapshot = { ...SNAPSHOT, vault: null, recent, elsewhere: ["v0"] };
  const entries = vaultMenuEntries(vaultRows(snapshot), true, true, handlers([]));
  assertEquals(entries.slice(0, 4).map((entry) => entry.label), names);
  assertEquals(entries[0]?.hint, "Open in another window");
  assertEquals(entries[0]?.disabled, true);
  // Only the vaults no window holds are offered in a new window of their own.
  const windows = entries.find((entry) => entry.label === "Open in new window");
  assertEquals(windows?.items?.length, 3);
  assertEquals(Object.getPrototypeOf(entries[0]), Object.prototype);
});

Deno.test("vault menu: Export vault is left out where Home cannot write an export, so it is no dead end", () => {
  const entries = vaultMenuEntries(vaultRows(SNAPSHOT), true, false, handlers([]));
  assert(!entries.some((entry) => entry.label === "Export vault"));
  assertEquals(entries.at(-1)?.label, "Vault settings");
});

Deno.test("vault menu: every dimmed vault row says why, in its description or its hint (#3688)", () => {
  const snapshot: NavSnapshot = {
    ...SNAPSHOT,
    recent: [
      record("a", "Research"),
      record("b", "Personal"),
      record("c", "Gone", "missing"),
      record("d", "Broken", "damaged"),
    ],
    elsewhere: ["b"],
  };
  const entries = vaultMenuEntries(vaultRows(snapshot), true, true, handlers([]));
  const dimmed = entries.filter((entry) => entry.disabled === true);
  assert(dimmed.length >= 3, "the open vault, one held elsewhere and the ones that will not open");
  for (const entry of dimmed) {
    const said = entry.description ?? entry.hint ?? "";
    assert(said.trim() !== "", `${entry.label} says why it is dimmed`);
  }
  assertEquals(entries[0]?.description, "Already open in this window");
  // A row that can be chosen has no reason to give.
  const open = vaultMenuEntries(
    vaultRows({ ...SNAPSHOT, recent: [record("b", "Personal")] }),
    false,
    false,
    handlers([]),
  );
  assertEquals(open.find((entry) => entry.label === "Personal")?.description, undefined);
});
