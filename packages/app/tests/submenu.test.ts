import { assert, assertEquals } from "@std/assert";
import { ownField } from "@notorious/validation";
import { type MenuEntry, menuEntryAt, menuRows } from "../src/overlays.tsx";

const ran: string[] = [];
const ENTRIES: MenuEntry[] = [
  { label: "Open", run: () => ran.push("open") },
  { label: "", separator: true },
  {
    label: "Move to project",
    items: [
      { label: "Japan", run: () => ran.push("japan") },
      { label: "Work", run: () => ran.push("work") },
    ],
  },
];

Deno.test("menuRows: a submenu's rows are valued by their path through it", () => {
  const rows = menuRows(ENTRIES);
  const named = rows.map((row) => ownField(row, "value") ?? ownField(row, "type"));
  assertEquals(named, ["0", "separator", "2"]);
  const submenu = rows[2];
  assertEquals(ownField(submenu, "type"), "submenu");
  const items = ownField(submenu, "items");
  assert(Array.isArray(items));
  assertEquals(items.map((row) => ownField(row, "value")), ["2.0", "2.1"]);
});

Deno.test("menuEntryAt: a row's value finds its entry, in the menu or a submenu", () => {
  ran.length = 0;
  menuEntryAt(ENTRIES, "0")?.run?.();
  menuEntryAt(ENTRIES, "2.1")?.run?.();
  assertEquals(ran, ["open", "work"]);
});

Deno.test("menuEntryAt: hostile: a value naming no entry finds nothing and runs nothing", () => {
  for (const value of ["9", "2.9", "0.0", "", "-1", "1e3", "__proto__", "2.constructor", "2..1"]) {
    assertEquals(menuEntryAt(ENTRIES, value)?.run, undefined, value);
  }
  assertEquals(menuEntryAt(ENTRIES, "1.1.1.1.1"), undefined, "deeper than the kit's four levels");
  assertEquals(menuEntryAt(ENTRIES, "9".repeat(5000)), undefined);
});
