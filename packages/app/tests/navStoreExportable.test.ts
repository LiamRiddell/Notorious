/**
 * Whether Home can write an export, which the navigation panel's Export vault row reads
 * (ADR-0565). Until a Home reports, the row shows; a Home that cannot export hides it while it is
 * shown, and the default comes back when it goes.
 */
import { assertEquals } from "@std/assert";
import { reportExportable, useNavStore } from "../src/navStore.ts";

Deno.test("exportable: true before any Home reports", () => {
  assertEquals(useNavStore.getState().exportable, true);
});

Deno.test("exportable: a Home that cannot export hides the row, and the default returns when it goes", () => {
  const leave = reportExportable(false);
  assertEquals(useNavStore.getState().exportable, false);
  leave();
  assertEquals(useNavStore.getState().exportable, true);
});

Deno.test("exportable: a Home that can export shows the row, and a second report replaces the first", () => {
  const first = reportExportable(false);
  const second = reportExportable(true);
  assertEquals(useNavStore.getState().exportable, true);
  first();
  second();
  assertEquals(useNavStore.getState().exportable, true);
});
