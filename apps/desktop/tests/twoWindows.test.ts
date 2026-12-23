/**
 * Two windows on the real core worker (#246, ADR-0271): the window host, the headless shell, the
 * core host and the core worker joined as the app joins them. A second window opens a different
 * vault through the same command the page runs, each window's two bound functions are answered
 * for its own vault, a closed window ends only its own session, and the hostile paths (a window
 * that is gone, a vault the other window holds, a crash of one window's session) leave the other
 * window working.
 */
import { assert, assertEquals } from "@std/assert";
import { HeadlessShell, type HeadlessWindow } from "@notorious/shell";
import { NO_FOLDER_DIALOG } from "@notorious/core";
import { recordOf } from "@notorious/core/testing";
import { CoreHost } from "../coreHost.ts";
import { CoreWindowSessions } from "../coreSessions.ts";
import { LateWindowRequests, wireWindows } from "../windowWiring.ts";
import { removeWithRetry } from "#test-kit";

/**
 * Removes a test folder, trying again for a short while: on Windows a file a worker just let go of
 * can stay held for a moment.
 */
async function removeFolder(path: string): Promise<void> {
  for (let tries = 1;; tries++) {
    try {
      await removeWithRetry(path);
      return;
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return;
      if (tries >= 40) throw error;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}

/**
 * The text at `path` in a value, failing the test when there is none.
 */
function textOf(value: unknown, ...path: string[]): string {
  let at = value;
  for (const key of path) at = typeof at === "object" && at !== null ? Reflect.get(at, key) : null;
  if (typeof at !== "string") throw new Error(`no ${path.join(".")} in ${JSON.stringify(value)}`);
  return at;
}

/**
 * The app as `apps/desktop/window.ts` assembles it, on the real core worker and a headless shell:
 * two vaults made in the first window, the second on screen.
 */
async function withApp(
  run: (app: {
    host: CoreHost;
    shell: HeadlessShell;
    windows: ReturnType<typeof wireWindows>;
    first: { id: string; path: string };
    second: { id: string; path: string };
    focused: () => number;
  }) => Promise<void>,
): Promise<void> {
  const appFolder = await Deno.makeTempDir({ prefix: "notorious-two-windows-" });
  const shell = new HeadlessShell();
  const late = new LateWindowRequests(true);
  const host = await CoreHost.start({
    appFolder,
    person: "Sam",
    home: appFolder,
    build: "build-1",
    agentPort: 0,
    dialog: NO_FOLDER_DIALOG,
    windows: late,
  });
  let focused = 0;
  const windows = wireWindows(host, late, {
    openWindow: (handlers, end) =>
      shell.openWindow({
        ...handlers,
        title: "Notorious",
        width: 800,
        height: 600,
        html: "<!doctype html><title>x</title>",
        bindings: {
          notoriousRequest: (message) => end.receive(message),
          notoriousEvents: (cursor) => end.next(cursor),
        },
      }),
    sessions: new CoreWindowSessions(host),
    focusMain: () => void focused++,
    quit: () => {},
    caseInsensitive: Deno.build.os !== "linux",
  });
  try {
    const made = async (name: string) => {
      const reply = recordOf(
        await host.receive(call(1, "command.run", {
          command: "app.vault.create",
          input: { name, location: appFolder },
        })),
      );
      assertEquals(reply["ok"], true, JSON.stringify(reply));
      return {
        id: textOf(reply, "value", "vault", "id"),
        path: textOf(reply, "value", "vault", "path"),
      };
    };
    const first = await made("Research");
    const second = await made("Personal");
    // The wiring learns which vault the first window shows from the core's event.
    await until(async () => {
      const state = recordOf(await host.receive(call(2, "app.state")));
      return recordOf(recordOf(state["value"])["windows"])["canOpen"] === true;
    });
    await run({ host, shell, windows, first, second, focused: () => focused });
  } finally {
    await windows.closeAll().catch(() => {});
    await host.close();
    await removeFolder(appFolder);
  }
}

/**
 * A Core API request from a page.
 */
let requests = 100;
function call(_id: number, method: string, params: unknown = {}) {
  const id = requests++;
  return { type: "request", id, method, params };
}

/**
 * Waits until `ready` holds, or fails after ten seconds.
 */
async function until(ready: () => boolean | Promise<boolean>): Promise<void> {
  for (let tries = 0; tries < 400; tries++) {
    if (await ready()) return;
    await new Promise((done) => setTimeout(done, 25));
  }
  throw new Error("timed out");
}

/**
 * What a window's `notoriousRequest` answers to `message`.
 */
function ask(window: HeadlessWindow, message: unknown): Promise<unknown> {
  const bound = window.specification.bindings?.["notoriousRequest"];
  if (bound === undefined) throw new Error("the window has no request function");
  return Promise.resolve(bound(message));
}

/**
 * The vault id the app state a window answered names.
 */
async function vaultOfWindow(window: HeadlessWindow): Promise<string> {
  const reply = recordOf(await ask(window, call(7, "app.state")));
  assertEquals(reply["ok"], true, JSON.stringify(reply));
  return textOf(reply, "value", "vault", "id");
}

Deno.test("two windows: Open in new window opens a second window on a different vault and each is answered for its own", async () => {
  await withApp(async ({ host, shell, windows, first, second }) => {
    assertEquals(windows.canOpen, true);
    const answer = recordOf(
      await host.receive(call(2, "command.run", {
        command: "app.vault.open_in_window",
        input: { vault: first.id },
      })),
    );
    assertEquals(answer["ok"], true, JSON.stringify(answer));
    assertEquals(shell.windows.length, 1);
    const beside = shell.windows[0];
    assert(beside !== undefined);
    // The new window's page asks the core and is answered for the vault it shows, the first
    // window's page for its own.
    assertEquals(await vaultOfWindow(beside), first.id);
    const main = recordOf(await host.receive(call(3, "app.state")));
    assertEquals(textOf(main, "value", "vault", "id"), second.id);
    // The first window's launcher is told the other window holds its vault.
    assertEquals(windows.elsewhere, [first.id]);
    // Asking for the vault a window holds brings that window forward and opens no third one.
    const again = recordOf(
      await host.receive(call(4, "command.run", {
        command: "app.vault.open_in_window",
        input: { vault: first.id },
      })),
    );
    assertEquals(again["ok"], true);
    assertEquals(shell.windows.length, 1);
    assertEquals(beside.forwards, 1);
  });
});

Deno.test("two windows: closing the second window ends only its session and frees its vault", async () => {
  await withApp(async ({ host, shell, windows, first, second }) => {
    await host.receive(call(2, "command.run", {
      command: "app.vault.open_in_window",
      input: { vault: first.id },
    }));
    const beside = shell.windows[0];
    assert(beside !== undefined);
    assertEquals(await vaultOfWindow(beside), first.id);
    beside.close();
    await until(() => windows.elsewhere.length === 0);
    // The closed window's page is answered by name, never with a vault.
    const late = recordOf(await ask(beside, call(8, "app.state")));
    assertEquals(late["ok"], false);
    // The first window is untouched, and the vault can be opened in a new window again.
    assertEquals(
      textOf(recordOf(await host.receive(call(5, "app.state"))), "value", "vault", "id"),
      second.id,
    );
    const reopened = recordOf(
      await host.receive(call(6, "command.run", {
        command: "app.vault.open_in_window",
        input: { vault: first.id },
      })),
    );
    assertEquals(reopened["ok"], true, JSON.stringify(reopened));
    assertEquals(shell.windows.length, 2);
    const next = shell.windows[1];
    assert(next !== undefined);
    assertEquals(await vaultOfWindow(next), first.id);
  });
});

Deno.test("two windows: hostile: a vault no one listed is refused, and a window that is not open is answered by name", async () => {
  await withApp(async ({ host, shell, windows, second }) => {
    const unlisted = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
    for (const vault of [unlisted, second.id]) {
      const answer = recordOf(
        await host.receive(call(2, "command.run", {
          command: "app.vault.open_in_window",
          input: { vault },
        })),
      );
      // The first window's own vault is "opened" by doing nothing; the unlisted one is refused.
      assertEquals(answer["ok"], vault === second.id, vault);
    }
    assertEquals(shell.windows.length, 0);
    assertEquals(windows.elsewhere, []);
    // A page beyond the first cannot be reached by naming it: window names are the host's.
    const forged = recordOf(
      await host.receive(call(3, "app.state"), "window-9"),
    );
    assertEquals(forged["ok"], false);
    const odd = recordOf(await host.receive(call(4, "app.state"), "__proto__"));
    assertEquals(odd["ok"], false);
  });
});

Deno.test("two windows: quitting with a second window open saves both vaults", async () => {
  await withApp(async ({ host, shell, windows, first }) => {
    await host.receive(call(2, "command.run", {
      command: "app.vault.open_in_window",
      input: { vault: first.id },
    }));
    assertEquals(shell.windows.length, 1);
    await windows.closeAll();
    const beside = shell.windows[0];
    assert(beside !== undefined);
    assertEquals(beside.isClosed, true);
    assertEquals(await host.closeCheck(), { unsaved: false, agents: [] });
  });
});
