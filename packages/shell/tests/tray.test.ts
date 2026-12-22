import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { routeErrorLog } from "@notorious/validation/errorReports";
import {
  cleanMenu,
  cleanText,
  type DesktopTray,
  desktopTray,
  HeadlessShell,
  MAX_TRAY_ITEMS,
  MAX_TRAY_TEXT,
  menuIdOf,
} from "../module.ts";

const OPEN = { id: "open", label: "Open Notorious", enabled: true };
const QUIT = { id: "quit", label: "Quit Notorious", enabled: true };

Deno.test("tray: a menu keeps plain ids, one-line labels and tidy separators", () => {
  assertEquals(cleanMenu(["separator", OPEN, "separator", "separator", QUIT, "separator"]), [
    OPEN,
    "separator",
    QUIT,
  ]);
  const hostile = [
    { id: "Open", label: "x", enabled: true },
    { id: "a b", label: "x", enabled: true },
    { id: "", label: "x", enabled: true },
    ...PROTOTYPE_WORDS.map((id) => ({ id, label: "x", enabled: true })),
    { id: "ok", label: "line one\nline two\u0007", enabled: "yes" },
  ];
  assertEquals(Reflect.apply(cleanMenu, undefined, [hostile]), [{
    id: "ok",
    label: "line oneline two",
    enabled: false,
  }]);
  const many = Array.from(
    { length: 50 },
    (_, index) => ({ id: `i${index}`, label: "x", enabled: true }),
  );
  assertEquals(cleanMenu(many).length, MAX_TRAY_ITEMS);
  assertEquals(cleanText("x".repeat(500)).length, MAX_TRAY_TEXT);
});

Deno.test("tray: a menu click's id is read from whichever shape the runtime sends", () => {
  assertEquals(menuIdOf({ detail: { id: "quit" } }), "quit");
  assertEquals(menuIdOf({ id: "open" }), "open");
  assertEquals(menuIdOf({ menuId: "asking" }), "asking");
  assertEquals(menuIdOf({ detail: "open" }), "open");
  for (const junk of [null, 3, "quit", {}, { id: "Quit Notorious" }, { detail: { id: 7 } }]) {
    assertEquals(menuIdOf(junk), null);
  }
});

/**
 * A `Deno.Tray` double that records what it was given.
 */
class FakeDesktopTray extends EventTarget implements DesktopTray {
  icon: Uint8Array | null = null;
  tooltip = "";
  menu: readonly unknown[] = [];
  destroyed = false;
  onclick: ((event: Event) => void) | null = null;
  onmenuclick: ((event: Event) => void) | null = null;
  setIcon(png: Uint8Array): void {
    this.icon = png;
  }
  setTooltip(text: string): void {
    this.tooltip = text;
  }
  setMenu(items: readonly unknown[]): void {
    this.menu = items;
  }
  destroy(): void {
    this.destroyed = true;
  }
}

Deno.test("tray: the desktop tray gets its menu in deno desktop's shape and reports choices", () => {
  const fake = new FakeDesktopTray();
  const tray = desktopTray(fake);
  tray.setMenu([OPEN, "separator", QUIT]);
  assertEquals(fake.menu, [{ item: OPEN }, "separator", { item: QUIT }]);
  tray.setTooltip("Notorious\u0000, agents are working");
  assertEquals(fake.tooltip, "Notorious, agents are working");
  const chosen: string[] = [];
  let clicks = 0;
  tray.onMenu((id) => chosen.push(id));
  tray.onClick(() => clicks++);
  fake.onmenuclick?.(new CustomEvent("menuclick", { detail: { id: "quit" } }));
  fake.onmenuclick?.(new CustomEvent("menuclick", { detail: { id: "<script>" } }));
  fake.onclick?.(new Event("click"));
  assertEquals([chosen, clicks], [["quit"], 1]);
  tray.close();
  assertEquals(fake.destroyed, true);
});

Deno.test("tray: the headless tray runs only enabled items of its menu", () => {
  const shell = new HeadlessShell();
  const tray = shell.openTray(new Uint8Array([1]), "Notorious");
  assertEquals(shell.tray?.tooltip, "Notorious");
  const chosen: string[] = [];
  tray.onMenu((id) => chosen.push(id));
  tray.setMenu([OPEN, { id: "agents", label: "No agents are working", enabled: false }]);
  shell.tray?.choose("agents");
  shell.tray?.choose("missing");
  shell.tray?.choose("open");
  assertEquals(chosen, ["open"]);
});

Deno.test("menuIdOf reads a CustomEvent's detail, whose field is a getter on its class", () => {
  assertEquals(menuIdOf(new CustomEvent("menu", { detail: { id: "quit" } })), "quit");
  assertEquals(menuIdOf(new CustomEvent("menu", { detail: "open" })), "open");
  assertEquals(menuIdOf(new CustomEvent("menu", { detail: null })), null);
});

Deno.test("menuIdOf: hostile: a throwing getter, a proxy or a non-object names no item", () => {
  const throwing = Object.defineProperty({}, "id", {
    get: () => {
      throw new Error("boom");
    },
  });
  const proxy = new Proxy({}, {
    get() {
      throw new Error("trap");
    },
  });
  for (const event of [throwing, proxy, null, undefined, 7, "open", { detail: throwing }]) {
    assertEquals(menuIdOf(event), null);
  }
  for (const word of PROTOTYPE_WORDS) assertEquals(menuIdOf({ id: word }), null, word);
});

Deno.test("menuIdOf: a field that throws when read is logged as unexpected, from the shell", () => {
  const throwing = Object.defineProperty({}, "id", {
    get: () => {
      throw new Error("boom");
    },
  });
  const logged: string[] = [];
  const unroute = routeErrorLog((line) => logged.push(line));
  // Lines logged before the route was set arrive first; only this test's own are counted.
  logged.length = 0;
  try {
    assertEquals(menuIdOf(throwing), null);
  } finally {
    unroute();
  }
  assertEquals(logged.length, 1);
  const entry: unknown = Reflect.get(JSON.parse(logged[0] ?? "{}"), "error");
  assertEquals([Reflect.get(Object(entry), "code"), Reflect.get(Object(entry), "part")], [
    "unexpected",
    "shell",
  ]);
});
