/**
 * @module
 * The page's side of My colors (#219): a custom color set on a block goes to the core first, as
 * `app.palette.color.add`, and a palette name, No color or a color already first sends nothing;
 * Remove sends `app.palette.color.remove`; the list the popovers read is the app's state's, the
 * same list until it changes, and a change is heard; a refusal leaves the list and says why.
 * Without My colors (a test board), a board keeps its own custom colors and forgets one.
 */
import { messageText } from "../src/boardMessage.ts";
import { assert, assertEquals } from "@std/assert";
import { check, type Schema } from "@notorious/validation";
import { BoardStyles, type StyleHost } from "../src/boardStyles.ts";
import { type CommandBridge, myColorsPort } from "../src/myColors.ts";
import { useAppStore } from "../src/store/appStore.ts";
import type { AppSnapshot } from "../src/types.ts";

/**
 * The app's state with My colors `colors`.
 */
function appWith(colors: readonly string[]): AppSnapshot {
  return {
    vault: null,
    entries: [],
    recent: [],
    defaultLocation: "C:\\Users\\Ana\\Documents",
    person: "Ana",
    colors,
  };
}

/**
 * The app's state as the core answers it with no vault open and My colors `colors`.
 */
function coreAnswer(colors: readonly string[]): Record<string, unknown> {
  // Every field the core sends, at its value with no vault open and nothing waiting.
  return {
    ...appWith(colors),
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
    // The build, and nothing waiting: no crash, update, lost vault or close question.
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
 * A bridge that answers My colors commands as the core does, or refuses them all, recording each.
 */
function fakeBridge(refuse = false): CommandBridge & { sent: [string, unknown][] } {
  const sent: [string, unknown][] = [];
  return {
    sent,
    command: <Answer>(
      command: string,
      input: Readonly<Record<string, unknown>>,
      answer: Schema<Answer>,
    ) => {
      sent.push([command, input]);
      if (refuse) return Promise.reject(new Error("The core is busy"));
      const now = useAppStore.getState().app?.colors ?? [];
      const color = String(input["color"]);
      const next = command === "app.palette.color.add"
        ? [color, ...now.filter((kept) => kept !== color)]
        : now.filter((kept) => kept !== color);
      const read = check(answer, coreAnswer(next));
      return read.ok
        ? Promise.resolve(read.value)
        : Promise.reject(new Error(read.problem.message));
    },
  };
}

/**
 * Board styles over a host that records what runs, with My colors through `bridge`.
 */
function stylesOver(bridge: CommandBridge | null, said: string[] = []) {
  const ran: unknown[] = [];
  const host: StyleHost = {
    previewStyle: () => {},
    runAction: (target) => void ran.push(target),
    ...(bridge === null
      ? {}
      : { palette: myColorsPort(() => bridge, (message) => said.push(messageText(message))) }),
  };
  return { styles: new BoardStyles(host), ran };
}

/**
 * Lets the bridge's promises settle.
 */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

Deno.test("my colors: a custom color set goes first in My colors; names and repeats send nothing", async () => {
  useAppStore.getState().setApp(appWith(["#123456"]));
  const bridge = fakeBridge();
  const { styles, ran } = stylesOver(bridge);
  styles.restyle(["n1"], { fill: "#1a2b3c", border: "pink", textColor: "none" });
  await settle();
  assertEquals(ran.length, 1, "one change on the board");
  assertEquals(bridge.sent, [["app.palette.color.add", { color: "#1a2b3c" }]]);
  assertEquals(styles.recentColors(), ["#1a2b3c", "#123456"]);
  // The color first already: nothing written.
  styles.restyle(["n1"], { fill: "#1a2b3c" });
  await settle();
  assertEquals(bridge.sent.length, 1);
  // The same list until it changes, so a popover draws again only when it does.
  assert(styles.recentColors() === styles.recentColors());
});

Deno.test("my colors: Remove sends one remove, is heard, and a color not kept sends nothing", async () => {
  useAppStore.getState().setApp(appWith(["#aaaaaa", "#bbbbbb"]));
  const bridge = fakeBridge();
  const { styles } = stylesOver(bridge);
  let heard = 0;
  const stop = styles.subscribeColors(() => heard++);
  styles.forgetColor("#aaaaaa");
  await settle();
  assertEquals(bridge.sent, [["app.palette.color.remove", { color: "#aaaaaa" }]]);
  assertEquals(styles.recentColors(), ["#bbbbbb"]);
  assertEquals(heard, 1);
  styles.forgetColor("#cccccc");
  await settle();
  assertEquals(bridge.sent.length, 1);
  stop();
  // Another window's change is heard through the app's state too, once stopped not.
  useAppStore.getState().setApp(appWith(["#dddddd"]));
  assertEquals(heard, 1);
});

Deno.test("my colors: a refusal leaves the list as it was and says why", async () => {
  useAppStore.getState().setApp(appWith(["#123456"]));
  const said: string[] = [];
  const { styles } = stylesOver(fakeBridge(true), said);
  styles.restyle(["n1"], { fill: "#654321" });
  await settle();
  assertEquals(styles.recentColors(), ["#123456"]);
  assertEquals(said, ["The core is busy"]);
});

Deno.test("my colors: with none, a board keeps its own custom colors and forgets one", () => {
  const { styles } = stylesOver(null);
  let heard = 0;
  styles.subscribeColors(() => heard++);
  styles.restyle(["n1"], { fill: "#111111" });
  styles.restyle(["n1"], { border: "#222222", fill: "__proto__" });
  assertEquals(styles.recentColors(), ["#222222", "#111111"]);
  styles.forgetColor("#111111");
  assertEquals(styles.recentColors(), ["#222222"]);
  assertEquals(heard, 3);
});
