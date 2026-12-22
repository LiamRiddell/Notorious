/**
 * @module
 * The page's side of brand colors (#221, ADR-0182): Add sends `vault.brand.color.add` with the
 * name and hex, Rename and Remove send theirs for a color the vault has and nothing for one gone
 * or a name unchanged; the list the popovers read is the app's state's, the same list until it
 * changes, and a change is heard; a refusal (a 51st color, a hostile name) leaves the list and
 * says why; the board's styles hand the port to the popovers, and none without a vault.
 */
import { messageText } from "../src/boardMessage.ts";
import { assert, assertEquals } from "@std/assert";
import { APP_SNAPSHOT, type BrandColor } from "@notorious/protocol";
import { check, type Schema } from "@notorious/validation";
import { BoardStyles } from "../src/boardStyles.ts";
import { brandColorsPort } from "../src/brandColors.ts";
import type { CommandBridge } from "../src/myColors.ts";
import { useAppStore } from "../src/store/appStore.ts";

/**
 * The app's state as the core answers it with a vault open keeping `brandColors`.
 */
function coreAnswer(brandColors: readonly BrandColor[]): Record<string, unknown> {
  // Every field the core sends, at its value with nothing waiting.
  return {
    vault: {
      id: "01JB8Q00000000000000000VKT",
      name: "Studio",
      path: "C:\\Vaults\\Studio",
      brandColors,
    },
    entries: [],
    recent: [],
    defaultLocation: "C:\\Users\\Ana\\Documents",
    person: "Ana",
    summaries: {},
    removed: [],
    agentEndpoint: null,
    folderDialog: true,
    approvals: [],
    preferences: {
      launch: "last",
      theme: "system",
      close: "tray",
      singleKeys: "on",
      exchangeRates: "off",
      minimap: "shown",
      navigation: "auto",
      wheel: "pans",
      cursors: "shown",
      bringing: "follow",
      toolbar: "always",
      alignment: "on",
      grid: "dots",
      spelling: "on",
      proximity: "off",
      smartDrawing: "off",
      contrast: "off",
      precise: "off",
      linkPreviews: "off",
      updates: "on",
      language: "auto",
      motion: "system",
    },
    version: "0.8.0",
    opening: null,
    health: { saveProblem: null, diskFull: false, skipped: [], reach: "ok" },
    crash: null,
    working: [],
    whatsNew: null,
    update: { state: "none" },
    lostVault: null,
    closeAsked: false,
  };
}

/**
 * The brand colors the store holds now.
 */
function held(): readonly BrandColor[] {
  return useAppStore.getState().app?.vault?.brandColors ?? [];
}

/**
 * The list after `command` with `input`, as the vault keeps it: added last, renamed, removed.
 */
function changed(command: string, input: Readonly<Record<string, unknown>>): BrandColor[] {
  const now = held();
  const id = String(input["id"]);
  if (command === "vault.brand.color.add") {
    return [...now, {
      id: `b${now.length + 1}`,
      name: String(input["name"]),
      hex: String(input["hex"]),
    }];
  }
  if (command === "vault.brand.color.rename") {
    return now.map((color) => color.id === id ? { ...color, name: String(input["name"]) } : color);
  }
  return now.filter((color) => color.id !== id);
}

/**
 * A bridge that answers brand color commands as the core does, refusing what the vault refuses
 * (the app's state then fails to read), and recording each.
 */
function fakeBridge(refusal?: string): CommandBridge & { sent: [string, unknown][] } {
  const sent: [string, unknown][] = [];
  return {
    sent,
    command: <Answer>(
      command: string,
      input: Readonly<Record<string, unknown>>,
      answer: Schema<Answer>,
    ) => {
      sent.push([command, input]);
      if (refusal !== undefined) return Promise.reject(new Error(refusal));
      const read = check(answer, coreAnswer(changed(command, input)));
      return read.ok
        ? Promise.resolve(read.value)
        : Promise.reject(new Error(read.problem.message));
    },
  };
}

/**
 * Starts with the vault keeping `colors`.
 */
function start(colors: readonly BrandColor[]): void {
  const read = check(APP_SNAPSHOT, coreAnswer(colors));
  assert(read.ok, read.ok ? "" : `${read.problem.path} ${read.problem.message}`);
  useAppStore.getState().setApp(read.value);
}

/**
 * Lets the bridge's answers land.
 */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

Deno.test("brand colors: add, rename and remove go to the vault, and are heard", async () => {
  start([]);
  const bridge = fakeBridge();
  const said: string[] = [];
  const port = brandColorsPort(() => bridge, (message) => void said.push(messageText(message)));
  let heard = 0;
  const stop = port.subscribe(() => heard++);
  const before = port.colors();
  assertEquals(port.colors(), before, "the same list until it changes");
  port.add("Signal", "#ff5a36");
  await settle();
  assertEquals(port.colors(), [{ id: "b1", name: "Signal", hex: "#ff5a36" }]);
  port.rename("b1", "Signal red");
  await settle();
  assertEquals(port.colors()[0]?.name, "Signal red");
  // A name unchanged and a color gone send nothing.
  port.rename("b1", "Signal red");
  port.rename("gone", "Ink");
  port.remove("gone");
  port.remove("b1");
  await settle();
  stop();
  assertEquals(port.colors(), []);
  assertEquals(bridge.sent.map(([command]) => command), [
    "vault.brand.color.add",
    "vault.brand.color.rename",
    "vault.brand.color.remove",
  ]);
  assertEquals([heard, said], [3, []]);
});

Deno.test("hostile: a refused or unreadable change leaves the list and says why", async () => {
  const signal = { id: "b1", name: "Signal", hex: "#ff5a36" };
  start([signal]);
  const said: string[] = [];
  const full = brandColorsPort(
    () => fakeBridge("A vault keeps 50 brand colors at most"),
    (message) => void said.push(messageText(message)),
  );
  full.add("Ink", "#111111");
  await settle();
  // A name with a direction override, or a hex in capitals, fails the answer's read.
  const sly = brandColorsPort(
    () => fakeBridge(),
    (message) => void said.push(messageText(message)),
  );
  sly.add("Sig\u202Enal", "#ff5a36");
  sly.add("__proto__", "#FF5A36");
  await settle();
  assertEquals(held(), [signal]);
  assertEquals(said.length, 3);
  assertEquals(said[0], "A vault keeps 50 brand colors at most");
});

Deno.test("brand colors: the board's styles hand the port on, and none without a vault", () => {
  const port = brandColorsPort(() => fakeBridge(), () => {});
  const host = { previewStyle: () => {}, runAction: () => {} };
  assertEquals(new BoardStyles({ ...host, brand: port }).brand, port);
  assertEquals(new BoardStyles(host).brand, undefined);
});
