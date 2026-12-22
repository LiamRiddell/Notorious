import { assertEquals } from "@std/assert";
import { vaultRowEntries } from "../src/welcome.tsx";
import type { VaultRecord } from "../src/types.ts";

const VAULT: VaultRecord = {
  id: "01J0000000000000000000000A",
  name: "My vault",
  path: "C:\Vaults\My vault",
  lastOpened: "2026-10-06T09:00:00.000Z",
  status: null,
};

Deno.test("launcher menu: a vault that opens offers Open, then Remove from list", () => {
  const calls: string[] = [];
  const entries = vaultRowEntries(VAULT, {
    open: () => calls.push("open"),
    action: (action) => calls.push(action),
  });
  assertEquals(entries.map((entry) => entry.label), ["Open", "Remove from list"]);
  for (const entry of entries) entry.run?.();
  assertEquals(calls, ["open", "remove"]);
});

Deno.test("launcher menu: a vault that can't be found offers Locate in place of Open", () => {
  const calls: string[] = [];
  const entries = vaultRowEntries({ ...VAULT, status: "missing" }, {
    open: () => calls.push("open"),
    action: (action) => calls.push(action),
  });
  assertEquals(entries.map((entry) => entry.label), ["Locate", "Remove from list"]);
  entries[0]?.run?.();
  assertEquals(calls, ["locate"]);
});

Deno.test("launcher menu: a vault that needs a newer Notorious or is damaged can't be opened", () => {
  for (const status of ["newer", "damaged"] as const) {
    const [open] = vaultRowEntries({ ...VAULT, status }, { open: () => {}, action: () => {} });
    assertEquals([open?.label, open?.disabled], ["Open", true]);
  }
});
