import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { ExplorerContext, SHOW_IN_EXPLORER, vaultFilePath } from "../src/explorer.tsx";
import { exportedItem } from "../src/exportDialog.tsx";
import { HealthList, reachDialog } from "../src/vaultHealth.tsx";
import { vaultRowEntries } from "../src/welcome.tsx";
import type { VaultHealth, VaultRecord } from "../src/types.ts";

Deno.test("explorer: a skipped file's full path is the vault's folder and its vault path", () => {
  assertEquals(
    vaultFilePath("C:\\Vaults\\My vault", "docs/01J/changes/01K/000004.chg"),
    "C:\\Vaults\\My vault\\docs\\01J\\changes\\01K\\000004.chg",
  );
  assertEquals(vaultFilePath("C:\\Vaults\\My vault\\", "/tree"), "C:\\Vaults\\My vault\\tree");
  assertEquals(vaultFilePath("C:\\Vaults\\My vault", ""), "C:\\Vaults\\My vault");
});

Deno.test("explorer: after an export, the one file or the new folder is selected", () => {
  const folder = "C:\\Users\\Sam\\Documents";
  assertEquals(
    exportedItem({ folder, written: ["Trip budget.canvas"] }),
    `${folder}\\Trip budget.canvas`,
  );
  assertEquals(
    exportedItem({
      folder,
      written: ["Japan trip 2027/Budget.canvas", "Japan trip 2027/Ideas.canvas"],
    }),
    `${folder}\\Japan trip 2027`,
  );
  assertEquals(exportedItem({ folder, written: ["a.md", "b.md"] }), folder);
  assertEquals(exportedItem({ folder, written: [] }), folder);
  assertEquals(exportedItem({ folder: "/home/x/", written: ["a.canvas"] }), "/home/x/a.canvas");
});

Deno.test("explorer: the denied dialog offers it only where Explorer can be opened", () => {
  const denied: VaultHealth = { saveProblem: null, diskFull: false, skipped: [], reach: "denied" };
  assertEquals(reachDialog(denied, "My vault")?.actions, ["Try again", "Close vault"]);
  assertEquals(reachDialog(denied, "My vault", true)?.actions, [
    "Try again",
    SHOW_IN_EXPLORER,
    "Close vault",
  ]);
  const moved = reachDialog({ ...denied, reach: "moved" }, "My vault", true);
  assert(!moved?.actions.includes(SHOW_IN_EXPLORER), "a vault that is gone has nothing to show");
});

Deno.test("explorer: the launcher row menu offers it, except for a vault that can't be found", () => {
  const vault: VaultRecord = {
    id: "01J0000000000000000000000A",
    name: "My vault",
    path: "C:\\Vaults\\My vault",
    lastOpened: "2026-10-06T09:00:00.000Z",
    status: null,
  };
  const handlers = { open: () => {}, action: () => {} };
  assertEquals(vaultRowEntries(vault, handlers, true).map((entry) => entry.label), [
    "Open",
    SHOW_IN_EXPLORER,
    "Remove from list",
  ]);
  assertEquals(
    vaultRowEntries({ ...vault, status: "missing" }, handlers, true).map((entry) => entry.label),
    ["Locate", "Remove from list"],
  );
  assertEquals(vaultRowEntries(vault, handlers).length, 2);
});

Deno.test("explorer: Health offers it on each skipped file only where Explorer can be opened", () => {
  const health: VaultHealth = {
    saveProblem: null,
    diskFull: false,
    skipped: [{ path: "docs/01J/changes/01K/000004.chg", problem: "truncated" }],
    reach: "ok",
  };
  const without = renderToStaticMarkup(
    <HealthList health={health} vault="My vault" path="C:\\Vaults\\My vault" />,
  );
  assert(!without.includes(SHOW_IN_EXPLORER));
  const shown: string[] = [];
  const withIt = renderToStaticMarkup(
    <ExplorerContext.Provider value={(path) => shown.push(path)}>
      <HealthList health={health} vault="My vault" path="C:\\Vaults\\My vault" />
    </ExplorerContext.Provider>,
  );
  assertStringIncludes(withIt, SHOW_IN_EXPLORER);
});
