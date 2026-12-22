/**
 * A vault in a window of its own, on the person's screen (#246, ADR-0269): the launcher row says a
 * vault another window holds is open in another window, its menu offers Open in new window only
 * where a second window can open, and the navigation panel's vault menu lists the same. Both themes are drawn.
 * Hostile: a core that says nothing about windows, ids that look like vaults, and a vault that
 * did not open and is also reported as held.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { vaultRows } from "../src/goPanelModel.ts";
import { vaultMenuEntries } from "../src/navigationVaultMenu.ts";
import { rowWindows, vaultRowEntries, vaultRowState, Welcome } from "../src/welcome.tsx";
import type { AppSnapshot, VaultRecord } from "../src/types.ts";

const ONE = "01J0000000000000000000000A";
const TWO = "01J0000000000000000000000B";
const THREE = "01J0000000000000000000000C";

const record = (id: string, name: string, status: VaultRecord["status"] = null): VaultRecord => ({
  id,
  name,
  path: `C:\\Vaults\\${name}`,
  lastOpened: "2026-10-06T09:00:00.000Z",
  status,
});

const NOW = new Date("2026-10-06T11:00:00.000Z");
const handlers = { open: () => {}, action: () => {} };
const labels = (entries: readonly { label: string }[]) => entries.map((entry) => entry.label);

Deno.test("vault windows: a vault another window holds is open elsewhere, and others are not", () => {
  const windows = { canOpen: true, elsewhere: [ONE] };
  assertEquals(rowWindows(record(ONE, "Research"), windows), { elsewhere: true, canOpen: true });
  assertEquals(rowWindows(record(TWO, "Personal"), windows), { elsewhere: false, canOpen: true });
  // An older core says nothing about windows: nothing is elsewhere and no window can open.
  assertEquals(rowWindows(record(ONE, "Research"), undefined), {
    elsewhere: false,
    canOpen: false,
  });
  assertEquals(vaultRowState(record(ONE, "Research"), NOW, true).status, "open-elsewhere");
  assertEquals(vaultRowState(record(ONE, "Research"), NOW, false).status, undefined);
});

Deno.test("vault windows: a vault that did not open keeps saying why, even when a window holds it", () => {
  for (const status of ["missing", "newer", "damaged"] as const) {
    assertEquals(vaultRowState(record(ONE, "Research", status), NOW, true).status, status);
  }
});

Deno.test("vault windows: the row menu offers Open in new window only where one can open", () => {
  const open = record(TWO, "Personal");
  const none = { elsewhere: false, canOpen: false };
  const can = { elsewhere: false, canOpen: true };
  assertEquals(labels(vaultRowEntries(open, handlers, true, none)), [
    "Open",
    "Show in File Explorer",
    "Remove from list",
  ]);
  assertEquals(labels(vaultRowEntries(open, handlers, true, can)), [
    "Open",
    "Open in new window",
    "Show in File Explorer",
    "Remove from list",
  ]);
  // The menu of a row built the old way is unchanged.
  assertEquals(
    labels(vaultRowEntries(open, handlers, true)),
    labels(vaultRowEntries(open, handlers, true, none)),
  );
});

Deno.test("vault windows: a vault another window holds offers its window, not a second writer", () => {
  const held = record(ONE, "Research");
  const entries = vaultRowEntries(held, handlers, false, { elsewhere: true, canOpen: true });
  assertEquals(labels(entries), ["Show window", "Remove from list"]);
  // Nothing offers to open the same vault again in another window.
  assert(!labels(entries).includes("Open in new window"));
});

Deno.test("vault windows: a vault that did not open offers no window", () => {
  const can = { elsewhere: false, canOpen: true };
  assertEquals(labels(vaultRowEntries(record(ONE, "Research", "missing"), handlers, true, can)), [
    "Locate",
    "Remove from list",
  ]);
  const damaged = vaultRowEntries(record(ONE, "Research", "damaged"), handlers, false, can);
  assert(!labels(damaged).includes("Open in new window"));
  assertEquals(damaged[0]?.disabled, true);
});

Deno.test("vault windows: the row's actions reach the open and the window handlers", () => {
  const ran: string[] = [];
  const entries = vaultRowEntries(
    record(TWO, "Personal"),
    {
      open: () => ran.push("open"),
      action: (action) => ran.push(action),
    },
    false,
    { elsewhere: false, canOpen: true },
  );
  for (const entry of entries) entry.run?.();
  assertEquals(ran, ["open", "open-in-window", "remove"]);
  ran.length = 0;
  const shown = vaultRowEntries(
    record(ONE, "Research"),
    {
      open: () => ran.push("open"),
      action: (action) => ran.push(action),
    },
    false,
    { elsewhere: true, canOpen: true },
  );
  shown[0]?.run?.();
  assertEquals(ran, ["open"], "Show window opens the vault, which the core turns into the window");
});

const APP: AppSnapshot = {
  vault: null,
  entries: [],
  recent: [record(ONE, "Research"), record(TWO, "Personal"), record(THREE, "Client work")],
  defaultLocation: "C:\\Vaults",
  person: "Sam",
};

const idle = () => Promise.resolve();
const ACTIONS = { createVault: idle, openVault: idle, forgetVault: idle, refresh: idle };

Deno.test("vault windows: the launcher says Open in another window, in both themes", () => {
  for (const theme of ["light", "dark"]) {
    const page = renderToStaticMarkup(
      <div data-theme={theme}>
        <Welcome
          app={{ ...APP, windows: { canOpen: true, elsewhere: [ONE] } }}
          actions={{ ...ACTIONS, openInWindow: idle }}
        />
      </div>,
    );
    assertStringIncludes(page, "Research");
    assertStringIncludes(page, "Open in another window");
    // Only the one vault is open elsewhere.
    assertEquals(page.split("Open in another window").length - 1, 1, theme);
    const quiet = renderToStaticMarkup(
      <div data-theme={theme}>
        <Welcome app={APP} actions={ACTIONS} />
      </div>,
    );
    assert(!quiet.includes("Open in another window"), "an older core marks nothing");
  }
});

Deno.test("vault windows: the vault menu lists the other vaults, marks the held one and offers a new window", () => {
  const snapshot = {
    entries: [],
    board: null,
    vault: { id: ONE, name: "Research" },
    recent: APP.recent,
    elsewhere: [TWO],
  };
  const handlers = {
    show: () => {},
    openVault: () => {},
    openInWindow: () => {},
    settings: () => {},
    exportVault: () => {},
  };
  const entries = vaultMenuEntries(vaultRows(snapshot), true, true, handlers);
  assertEquals(labels(entries).slice(0, 5), [
    "Research",
    "Personal",
    "Client work",
    "Open another vault…",
    "Open in new window",
  ]);
  // The vault open here is dimmed and checked; the held one is dimmed and says why.
  assertEquals(entries[0]?.disabled, true);
  assertEquals(entries[1]?.hint, "Open in another window");
  assertEquals(entries[1]?.disabled, true);
  assertEquals(entries[2]?.hint, undefined);
  assertEquals(entries[2]?.disabled, false);
  // The submenu lists only vaults no window holds.
  assertEquals(labels(entries[4]?.items ?? []), ["Client work"]);
  // Without a second window the menu offers none.
  assert(
    !labels(vaultMenuEntries(vaultRows(snapshot), false, true, handlers)).includes(
      "Open in new window",
    ),
  );
});

Deno.test("vault windows: hostile: ids that look like vaults, and names like inherited properties", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const windows = { canOpen: true, elsewhere: [word] };
      assertEquals(rowWindows(record(ONE, word), windows).elsewhere, false);
      assertEquals(rowWindows(record(word, word), windows).elsewhere, true, "only the exact id");
      labels(
        vaultRowEntries(
          record(word, word),
          handlers,
          true,
          rowWindows(record(word, word), windows),
        ),
      );
    }
  });
  // A look-alike id is not the held vault.
  const windows = { canOpen: true, elsewhere: [ONE] };
  assertEquals(rowWindows(record(ONE.toLowerCase(), "Research"), windows).elsewhere, false);
  assertEquals(rowWindows(record(`${ONE}\u200B`, "Research"), windows).elsewhere, false);
});
