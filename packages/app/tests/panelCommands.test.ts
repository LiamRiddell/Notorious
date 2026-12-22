/**
 * The side panel's commands (#453): Activity opens and closes the one panel, the board store
 * keeps the past moment while History shows, and a hostile input is refused by name without
 * touching Object.prototype. History's commands are the history plugin's, tested in its package.
 */
import { assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { InputError, VIEW_COMMANDS } from "@notorious/commands";
import { PageCommands } from "../src/pageCommands/pageCommands.ts";
import { useBoardStore } from "../src/store/boardStore.ts";
import { recordingPort } from "./recordingPort.ts";

Deno.test("panel commands: Activity toggles the one side panel", () => {
  const { port, log } = recordingPort();
  const commands = new PageCommands(port);
  commands.run("app.activity.toggle", {});
  commands.run("app.activity.toggle", {});
  commands.run("app.activity.toggle", { visible: false });
  assertEquals(log, ["panel activity", "panel closed", "panel closed"]);
});

Deno.test("panel commands: closing Activity while History shows leaves the panel alone", () => {
  const { port, log } = recordingPort({ sidePanel: "history" });
  const commands = new PageCommands(port);
  commands.run("app.activity.toggle", { visible: false });
  assertEquals(log, ["panel history"]);
});

Deno.test("panel commands: a visible flag that is not true or false is refused", () => {
  const { port, log } = recordingPort();
  const commands = new PageCommands(port);
  for (const visible of ["yes", 1, null, [], {}]) {
    assertThrows(() => commands.run("app.activity.toggle", { visible }), InputError);
  }
  assertEquals(log, []);
});

Deno.test("panel commands: prototype words as input change nothing", async () => {
  await expectPrototypeUntouched(() => {
    const { port } = recordingPort();
    const commands = new PageCommands(port);
    for (const word of PROTOTYPE_WORDS) {
      try {
        commands.run("app.activity.toggle", { [word]: true, visible: word });
      } catch (error) {
        assertEquals(error instanceof InputError, true);
      }
    }
  });
});

Deno.test("panel commands: Activity is a registered view command, and History is the history plugin's", () => {
  const names = VIEW_COMMANDS.map((command) => command.name);
  assertEquals(names.includes("app.activity.toggle"), true);
  // History's commands are the history plugin's package's, composed by the app (ADR-0378).
  for (const name of ["app.history.toggle", "app.history.view", "app.history.back"]) {
    assertEquals(names.includes(name), false, name);
  }
});

Deno.test("panel state: opening a view, switching it or closing it leaves any past moment", () => {
  // Reset, then step through opening, switching and closing the panel with a moment viewed.
  const store = useBoardStore.getState();
  store.reset();
  store.setSidePanel("history");
  store.setPastIndex(7);
  store.setSidePanel("history");
  assertEquals(
    useBoardStore.getState().pastIndex,
    7,
    "the same view keeps the moment",
  );
  store.setSidePanel("activity");
  assertEquals(useBoardStore.getState().pastIndex, null);
  store.setSidePanel("history");
  store.setPastIndex(2);
  store.setSidePanel(null);
  assertEquals(useBoardStore.getState().pastIndex, null);
  assertEquals(useBoardStore.getState().sidePanel, null);
  store.setPastIndex(3);
  store.reset();
  assertEquals(
    useBoardStore.getState().pastIndex,
    null,
    "a board that unloads leaves the moment",
  );
});
