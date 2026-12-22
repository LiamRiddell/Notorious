/**
 * Choosing a folder with Windows' own dialog: the dialog worker's fence, one dialog at a time,
 * and the bridge request the page sends. The dialog itself needs a person to answer it, so
 * these tests use a stand-in for the worker's answer; the worker's own code runs for real,
 * without the FFI grant, where it must refuse honestly.
 */
import { assert, assertEquals, assertObjectMatch, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { DIALOG_LIBRARIES, GIO_LIBRARIES, linkLibraries, linkPlatform } from "@notorious/shell";
import { check } from "@notorious/validation";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { APP_SNAPSHOT, readMessageId, WorkerChannel, type WorkerLike } from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import {
  AppCore,
  PageBridge,
  type RunningThread,
  startThread,
  threadPermissions,
} from "@notorious/core";
import {
  DIALOG_THREAD,
  FolderDialog,
  folderDialogAvailable,
  linkOpenerAvailable,
  MAX_WAITING_LINKS,
} from "../dialogThread.ts";
import { send } from "@notorious/core/testing";
import {
  InvalidOperationError,
  LimitExceededError,
  NotSupportedError,
} from "@notorious/validation/errors";

/**
 * A stand-in for the dialog worker's thread: it answers every call with `value`, after
 * `wait`, and records what it was asked and how often it was closed.
 */
class DialogStandIn implements WorkerLike {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  readonly asked: Readonly<Record<string, unknown>>[] = [];
  closed = 0;

  constructor(readonly value: unknown, readonly wait: Promise<void>) {}

  postMessage(message: Readonly<Record<string, unknown>>): void {
    this.asked.push(message);
    const id = readMessageId(message);
    const data = { type: "dialog.reply", id, value: this.value };
    void this.wait.then(() => this.onmessage?.(new MessageEvent("message", { data })));
  }

  terminate(): void {
    this.closed++;
  }
}

/**
 * A stand-in dialog worker that answers `folder`, recording what it was asked and whether
 * it was closed.
 */
function fakeWorker(folder: unknown, wait: Promise<void> = Promise.resolve()) {
  return answering({ folder }, wait);
}

/**
 * A stand-in dialog worker that answers `value` as it is, whatever was asked.
 */
function answering(value: unknown, wait: Promise<void> = Promise.resolve()) {
  const worker = new DialogStandIn(value, wait);
  // Each dialog starts its own thread, as the real one does, and closes it when it is done.
  const start = () => {
    const thread: RunningThread = {
      specification: DIALOG_THREAD,
      channel: new WorkerChannel(worker),
    };
    return Promise.resolve(thread);
  };
  return { start, asked: worker.asked, closed: () => worker.closed };
}

Deno.test("the dialog worker may load only the dialog's libraries and read only its own code", () => {
  const permissions = threadPermissions(DIALOG_THREAD, { vault: "C:/vault", searchIndex: "C:/x" });
  // Windows: the dialog's four libraries. Elsewhere there is no folder dialog and the worker is
  // started only to open a link, so it holds that system's link libraries and no Windows one.
  if (Deno.build.os === "windows") {
    assertEquals(permissions.ffi, Object.values(DIALOG_LIBRARIES));
  } else {
    assertEquals(permissions.ffi, [...linkLibraries(linkPlatform())]);
    const windowsLibraries: readonly (string | URL)[] = Object.values(DIALOG_LIBRARIES);
    assertEquals(
      (Array.isArray(permissions.ffi) ? permissions.ffi : []).some((path) =>
        windowsLibraries.includes(path)
      ),
      false,
    );
  }
  assertEquals(permissions.write, false);
  assertEquals(permissions.net, false);
  assertEquals(permissions.run, false);
  assertEquals(permissions.env, false);
  const read = permissions.read;
  assert(Array.isArray(read), "the dialog worker reads a list of paths");
  assertEquals(read.some((path) => String(path).includes("vault")), false, "never the vault");
});

Deno.test("a folder chosen comes back, and the worker is closed after every dialog", async () => {
  const worker = fakeWorker("D:\\Exports");
  const dialog = new FolderDialog(true, worker.start);
  assertEquals(
    await dialog.choose({ title: "Choose where to export", startIn: "C:\\" }),
    "D:\\Exports",
  );
  assertObjectMatch(worker.asked[0] ?? {}, {
    type: "dialog.folder",
    title: "Choose where to export",
    startIn: "C:\\",
  });
  assertEquals(worker.closed(), 1);
});

Deno.test("a canceled dialog, or an answer that is not a folder, comes back as null", async () => {
  for (const answer of [null, "", 3, { path: "C:\\" }, undefined]) {
    const dialog = new FolderDialog(true, fakeWorker(answer).start);
    assertEquals(await dialog.choose({ title: "Choose", startIn: null }), null);
  }
});

Deno.test("one dialog at a time: a second request while one is open is refused", async () => {
  let release = () => {};
  const open = new Promise<void>((resolve) => release = resolve);
  const worker = fakeWorker("C:\\One", open);
  const dialog = new FolderDialog(true, worker.start);
  const first = dialog.choose({ title: "First", startIn: null });
  await assertRejects(
    () => dialog.choose({ title: "Second", startIn: null }),
    InvalidOperationError,
    "already open",
  );
  release();
  assertEquals(await first, "C:\\One");
  assertEquals(await dialog.choose({ title: "Third", startIn: null }), "C:\\One");
});

Deno.test("a worker that fails to start leaves the dialog free for the next try", async () => {
  let tries = 0;
  const dialog = new FolderDialog(true, () => {
    tries++;
    return tries === 1 ? Promise.reject(new Error("no worker")) : fakeWorker("C:\\Two").start();
  });
  await assertRejects(() => dialog.choose({ title: "Choose", startIn: null }), Error, "no worker");
  assertEquals(await dialog.choose({ title: "Choose", startIn: null }), "C:\\Two");
});

Deno.test("where the dialog is not available, choosing refuses without starting a worker", async () => {
  let started = false;
  const dialog = new FolderDialog(false, () => {
    started = true;
    return fakeWorker("C:\\").start();
  });
  await assertRejects(
    () => dialog.choose({ title: "Choose", startIn: null }),
    NotSupportedError,
    "not available",
  );
  assertEquals(started, false);
  // The tests run without --allow-ffi, so the real check says the same.
  assertEquals(folderDialogAvailable(), false);
});

Deno.test("the real dialog worker, started without the grant, answers as its role and refuses", async () => {
  const unfenced = { ...DIALOG_THREAD, access: () => ({ read: [], write: [] }) };
  const thread = await startThread(unfenced, { vault: "", searchIndex: "" });
  try {
    await assertRejects(
      () => thread.channel.call({ type: "dialog.folder", title: "Choose", startIn: null }, []),
      Error,
      "not available",
    );
  } finally {
    thread.channel.close();
  }
});

Deno.test("the bridge's app.folder.choose reads its fields, and the snapshot says whether Browse shows", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-dialog-" });
  const worker = fakeWorker("C:\\Chosen");
  const core = await AppCore.start({
    appState: new MemoryAppState(),
    person: "Sam",
    defaultLocation: join(root, "Documents"),
    folderDialog: new FolderDialog(true, worker.start),
  }, () => newId());
  const bridge = new PageBridge(core);
  try {
    const state = await send(bridge, { type: "app.state" });
    assert(state.ok);
    const app = check(APP_SNAPSHOT, state.value);
    assert(app.ok, "app.state answers the app snapshot");
    assertEquals(app.value.folderDialog, true);
    const chosen = await send(bridge, {
      type: "app.folder.choose",
      title: "Choose",
      startIn: null,
    });
    assert(chosen.ok);
    assertEquals(chosen.value, "C:\\Chosen");
    // A blank title, an oversized one, a start folder that is not text and an extra field.
    const hostile = [
      { title: "  ", startIn: null },
      { title: "x".repeat(201), startIn: null },
      { title: "Choose", startIn: 3 },
      { title: "Choose", startIn: null, extra: "__proto__" },
      { title: "Choose" },
    ];
    for (const fields of hostile) {
      const reply = await send(bridge, { type: "app.folder.choose", ...fields });
      assertEquals(reply.ok, false, JSON.stringify(fields));
    }
    assertEquals(worker.asked.length, 1, "no refused request reached the dialog");
  } finally {
    bridge.close();
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("show: File Explorer is shown only when the worker answers that it was", async () => {
  assertEquals(await new FolderDialog(true, answering({ shown: true }).start).show("C:\\a"), true);
  assertEquals(
    await new FolderDialog(true, answering({ shown: false }).start).show("C:\\a"),
    false,
  );
  const worker = answering({ shown: true });
  await new FolderDialog(true, worker.start).show("C:\\Notes\\Budget.md");
  assertObjectMatch(worker.asked[0] ?? {}, { type: "dialog.show", path: "C:\\Notes\\Budget.md" });
  assertEquals(worker.closed(), 1, "the worker is closed after showing");
});

Deno.test("show and choose: hostile: answers of another shape read as not shown and canceled", async () => {
  await expectPrototypeUntouched(async () => {
    // Every odd value, an inherited answer, a smuggled field and each answer in the other's place.
    const odd = [
      ...VALUE_EDGES,
      Object.create({ shown: true, folder: "C:\\" }),
      { shown: "true" },
      { shown: true, extra: 1 },
      { folder: "C:\\", __proto__: { shown: true } },
      JSON.parse('{"shown": true, "__proto__": {"folder": "C:\\\\"}}'),
    ];
    for (const [index, value] of odd.entries()) {
      const shown = await new FolderDialog(true, answering(value).start).show("C:\\a");
      const label = `odd answer ${index}`;
      assertEquals(shown, false, label);
      const chosen = await new FolderDialog(true, answering(value).start).choose({
        title: "Choose",
        startIn: null,
      });
      assertEquals(chosen, null, label);
    }
    for (const word of PROTOTYPE_WORDS) {
      const chosen = await new FolderDialog(true, fakeWorker(word).start).choose({
        title: "Choose",
        startIn: null,
      });
      assertEquals(chosen, word, "a folder is any path text, kept as text");
    }
  });
});

Deno.test("save dialog: the file chosen comes back, asked with its name and type", async () => {
  const worker = answering({ file: "D:/Exports/Trip budget.canvas" });
  const dialog = new FolderDialog(true, worker.start);
  const request = {
    title: "Export Trip budget",
    startIn: "D:/Exports",
    fileName: "Trip budget.canvas",
    extension: "canvas",
    typeName: "JSON Canvas",
  };
  assertEquals(await dialog.save(request), "D:/Exports/Trip budget.canvas");
  assertObjectMatch(worker.asked[0] ?? {}, { type: "dialog.save", ...request });
  assertEquals(worker.closed(), 1);
  // A cancel, or an answer that is not a path, is null.
  for (const answer of [null, "", 7, {}]) {
    assertEquals(
      await new FolderDialog(true, answering({ file: answer }).start).save(request),
      null,
    );
  }
});

Deno.test("save dialog: one dialog at a time, shared with the folder dialog; none where unavailable", async () => {
  let release = () => {};
  const open = new Promise<void>((resolve) => release = resolve);
  const dialog = new FolderDialog(true, answering({ file: "C:/a.canvas" }, open).start);
  const request = {
    title: "Export",
    startIn: null,
    fileName: "a.canvas",
    extension: "canvas",
    typeName: "JSON Canvas",
  };
  const first = dialog.save(request);
  await assertRejects(
    () => dialog.choose({ title: "Folder", startIn: null }),
    InvalidOperationError,
    "already",
  );
  release();
  assertEquals(await first, "C:/a.canvas");
  await assertRejects(
    () => new FolderDialog(false, fakeWorker("x").start).save(request),
    NotSupportedError,
    "not available",
  );
});

Deno.test("save dialog: the bridge's app.file.save asks the host, and refuses malformed requests first", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-dialog-" });
  const worker = answering({ file: "D:/Exports/Trip budget.canvas" });
  const core = await AppCore.start({
    appState: new MemoryAppState(),
    person: "Sam",
    defaultLocation: join(root, "Documents"),
    folderDialog: new FolderDialog(true, worker.start),
  }, () => newId());
  const bridge = new PageBridge(core);
  const good = {
    title: "Export Trip budget",
    startIn: null,
    fileName: "Trip budget.canvas",
    extension: "canvas",
    typeName: "JSON Canvas",
  };
  try {
    const chosen = await send(bridge, { type: "app.file.save", ...good });
    assert(chosen.ok);
    assertEquals(chosen.value, "D:/Exports/Trip budget.canvas");
    // A blank title, a path for an extension, an overlong name, a number for a type and a field
    // the request does not have: each refused by the Core API's schema.
    const hostile = [
      { ...good, title: " " },
      { ...good, extension: "../exe" },
      { ...good, fileName: "x".repeat(201) },
      { ...good, typeName: 7 },
      { ...good, extra: true },
    ];
    for (const fields of hostile) {
      const reply = await send(bridge, { type: "app.file.save", ...fields });
      assertEquals(reply.ok, false, JSON.stringify(fields).slice(0, 80));
    }
    assertEquals(worker.asked.length, 1, "no refused request reached the dialog");
  } finally {
    bridge.close();
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("free space: the worker's count comes back, asked about the folder, and the worker is closed (#1381)", async () => {
  const worker = answering({ free: 6 * 1024 ** 3 });
  const free = await new FolderDialog(true, worker.start).freeSpace("D:/Exports");
  assertEquals(free, 6 * 1024 ** 3);
  assertObjectMatch(worker.asked[0] ?? {}, { type: "dialog.space", folder: "D:/Exports" });
  assertEquals(worker.closed(), 1, "the worker is closed after asking");
  assertEquals(
    await new FolderDialog(true, answering({ free: null }).start).freeSpace("D:/x"),
    null,
  );
});

Deno.test("free space: hostile: an answer of another shape reads as not known", async () => {
  await expectPrototypeUntouched(async () => {
    const odd = [
      ...VALUE_EDGES,
      { free: -1 },
      { free: 0.5 },
      { free: "100" },
      { free: 2 ** 60 },
      { free: 1, extra: 1 },
      Object.create({ free: 10 }),
      JSON.parse('{"__proto__": {"free": 10}}'),
      { shown: true },
    ];
    for (const [index, value] of odd.entries()) {
      const free = await new FolderDialog(true, answering(value).start).freeSpace("C:/a");
      assertEquals(free, null, `odd answer ${index}`);
    }
  });
});

Deno.test("free space: where the dialog's libraries are not granted, nothing is started and it is not known", async () => {
  let started = false;
  const dialog = new FolderDialog(false, () => {
    started = true;
    return answering({ free: 1 }).start();
  });
  assertEquals(await dialog.freeSpace("C:/a"), null);
  assertEquals(started, false);
});

Deno.test("free space: the real dialog worker without the grant answers not known, and refuses a path that climbs out", async () => {
  const unfenced = { ...DIALOG_THREAD, access: () => ({ read: [], write: [] }) };
  const thread = await startThread(unfenced, { vault: "", searchIndex: "" });
  try {
    const reply = await thread.channel.call({ type: "dialog.space", folder: "C:/Exports" }, []);
    assertEquals(reply["value"], { free: null });
    await assertRejects(
      () => thread.channel.call({ type: "dialog.space", folder: "C:/Exports/../Windows" }, []),
      Error,
      "not an absolute Windows folder",
    );
  } finally {
    thread.channel.close();
  }
});

Deno.test("open: a link is opened only when the worker answers that it was, and the worker is closed", async () => {
  assertEquals(
    await new FolderDialog(true, answering({ shown: true }).start).open("https://example.com/"),
    true,
  );
  assertEquals(
    await new FolderDialog(true, answering({ shown: false }).start).open("https://example.com/"),
    false,
  );
  const worker = answering({ shown: true });
  await new FolderDialog(true, worker.start).open("mailto:sam@example.com");
  assertObjectMatch(worker.asked[0] ?? {}, { type: "dialog.open", url: "mailto:sam@example.com" });
  assertEquals(worker.closed(), 1, "the worker is closed after opening");
});

Deno.test("open: hostile: an answer of another shape reads as not opened", async () => {
  await expectPrototypeUntouched(async () => {
    const odd = [
      ...VALUE_EDGES,
      Object.create({ shown: true }),
      { shown: "true" },
      { folder: "C:\\" },
      JSON.parse('{"shown": true, "__proto__": {"shown": false}}'),
    ];
    for (const [index, value] of odd.entries()) {
      const opened = await new FolderDialog(true, answering(value).start).open("https://a.co/");
      const shown = ownShown(value);
      assertEquals(opened, shown, `odd answer ${index}`);
    }
  });
});

/**
 * What a worker's answer says of whether the link opened, as the dialog reads it: only an object
 * whose one own field is `shown`, and `true`.
 */
function ownShown(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  if (Object.keys(value).join() !== "shown") return false;
  return Reflect.get(value, "shown") === true;
}

Deno.test("open: macOS and Linux open links with no folder dialog, and the dialog stays unavailable", async () => {
  const worker = answering({ shown: true });
  const dialog = new FolderDialog(false, worker.start, true);
  assertEquals([dialog.available, dialog.linksAvailable], [false, true]);
  assertEquals(await dialog.open("https://example.com/"), true);
  await assertRejects(
    () => dialog.choose({ title: "Choose", startIn: null }),
    NotSupportedError,
    "not available",
  );
  await assertRejects(() => dialog.show("/home/sam"), NotSupportedError, "can't be opened");
  assertEquals(worker.asked.length, 1, "only the link reached a worker");
  // The folder dialog alone does not open links where the host has no library for them.
  const none = answering({ shown: true });
  const folderOnly = new FolderDialog(true, none.start, false);
  await assertRejects(() => folderOnly.open("https://example.com/"), NotSupportedError, "links");
  assertEquals(none.asked, []);
  // Left out, links follow the dialog; and this run holds no grant, so neither is available.
  assertEquals(new FolderDialog(false, none.start).linksAvailable, false);
  assertEquals(new FolderDialog(true, none.start).linksAvailable, true);
  assertEquals(new FolderDialog().linksAvailable, false);
  assertEquals(linkOpenerAvailable(), false);
});

Deno.test("open: one link at a time, in order, each in a worker of its own", async () => {
  // Each worker waits at its own gate, so the order of starts shows whether the links overlap.
  const order: string[] = [];
  const gates: Array<() => void> = [];
  let started = 0;
  const dialog = new FolderDialog(true, () => {
    const mine = started++;
    const gate = new Promise<void>((resolve) => gates.push(resolve));
    const worker = new DialogStandIn({ shown: true }, gate);
    order.push(`start ${mine}`);
    const thread: RunningThread = {
      specification: DIALOG_THREAD,
      channel: new WorkerChannel(worker),
    };
    return Promise.resolve(thread);
  });
  const first = dialog.open("https://a.example/");
  const second = dialog.open("https://b.example/");
  await new Promise((resolve) => setTimeout(resolve, 20));
  assertEquals(order, ["start 0"], "the second waits for the first");
  gates[0]?.();
  assertEquals(await first, true);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assertEquals(order, ["start 0", "start 1"]);
  gates[1]?.();
  assertEquals(await second, true);
});

Deno.test("open: a worker that fails to start, or answers late, leaves the next link free", async () => {
  let tries = 0;
  const dialog = new FolderDialog(true, () => {
    tries++;
    if (tries === 1) return Promise.reject(new Error("no worker"));
    // The second never answers; the third does.
    return answering({ shown: true }, tries === 2 ? new Promise(() => {}) : Promise.resolve())
      .start();
  });
  await assertRejects(() => dialog.open("https://a.example/"), Error, "no worker");
  const late = answering({ shown: true }, new Promise(() => {}));
  const slow = new FolderDialog(true, late.start);
  await assertRejects(() => slow.open("https://a.example/", 30), Error);
  assertEquals(late.closed(), 1, "the worker that never answered is closed");
  // The link after it is not held up by it.
  assertEquals(await dialog.open("https://b.example/", 30).catch(() => "timed out"), "timed out");
  assertEquals(await dialog.open("https://c.example/"), true);
});

Deno.test("open: hostile: a page that presses without pause queues only so many links", async () => {
  const gate = new Promise<void>(() => {});
  const worker = answering({ shown: true }, gate);
  const dialog = new FolderDialog(true, worker.start);
  const waiting: Array<Promise<unknown>> = [];
  for (let index = 0; index <= MAX_WAITING_LINKS; index++) {
    waiting.push(dialog.open("https://a.example/", 50).catch((error: unknown) => error));
  }
  await assertRejects(() => dialog.open("https://a.example/"), LimitExceededError, "Too many");
  const settled = await Promise.all(waiting);
  assert(settled.every((outcome) => outcome instanceof Error), "each one gave up, none hung");
});

Deno.test("open: the real dialog worker, started without the grant, refuses a link by name", async () => {
  const unfenced = { ...DIALOG_THREAD, access: () => ({ read: [], write: [] }) };
  const thread = await startThread(unfenced, { vault: "", searchIndex: "" });
  try {
    await assertRejects(
      () => thread.channel.call({ type: "dialog.open", url: "https://example.com/" }, []),
      Error,
      "can't be opened",
    );
    // An address that is not a web page or an email address is refused before any library.
    await assertRejects(
      () => thread.channel.call({ type: "dialog.open", url: "file:///etc/passwd" }, []),
      Error,
    );
  } finally {
    thread.channel.close();
  }
});

/**
 * True on a Linux system with GIO in one of its places.
 */
function gioInstalled(): boolean {
  if (Deno.build.os !== "linux") return false;
  return GIO_LIBRARIES.some((path) => {
    try {
      return Deno.statSync(path).isFile;
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return false;
      throw error;
    }
  });
}

/**
 * The environment of a child that must find only the stand-in handler: the throwaway home holds
 * every folder GIO searches, and the others point at a folder that does not exist. The names are
 * the ones the XDG base directory specification and Deno give, so they are written as text.
 */
function standInEnvironment(home: string, config: string): Record<string, string> {
  const nowhere = join(home, "nowhere");
  const cache = Deno.env.get("XDG_CACHE_HOME") ?? join(Deno.env.get("HOME") ?? "/", ".cache");
  return Object.fromEntries([
    ["DENO_DIR", Deno.env.get("DENO_DIR") ?? join(cache, "deno")],
    ["HOME", home],
    ["XDG_DATA_HOME", join(home, "share")],
    ["XDG_DATA_DIRS", nowhere],
    ["XDG_CONFIG_HOME", config],
    ["XDG_CONFIG_DIRS", nowhere],
    ["XDG_CACHE_HOME", join(home, "cache")],
  ]);
}

/**
 * The lines the stand-in handler has written to `file`, none while it is not there yet.
 */
async function linesWritten(file: string): Promise<string[]> {
  try {
    return (await Deno.readTextFile(file)).split("\n").filter((line) => line !== "");
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return [];
    throw error;
  }
}

Deno.test({
  name:
    "open: on Linux the real dialog worker, fenced to GIO, hands a link to the stand-in handler",
  ignore: !gioInstalled(),
  fn: async () => {
    const home = await Deno.makeTempDir({ prefix: "notorious-link-worker-" });
    try {
      const applications = join(home, "share", "applications");
      const config = join(home, "config");
      const received = join(home, "received.txt");
      const handler = join(home, "handler.sh");
      await Deno.mkdir(applications, { recursive: true });
      await Deno.mkdir(config, { recursive: true });
      await Deno.writeTextFile(handler, `#!/bin/sh\nprintf '%s\\n' "$1" >> '${received}'\n`, {
        mode: 0o755,
      });
      await Deno.writeTextFile(
        join(applications, "notorious-stand-in.desktop"),
        `[Desktop Entry]\nType=Application\nName=Stand-in\nExec=${handler} %u\nNoDisplay=true\n` +
          "MimeType=x-scheme-handler/https;x-scheme-handler/mailto;\n",
      );
      await Deno.writeTextFile(
        join(config, "mimeapps.list"),
        "[Default Applications]\nx-scheme-handler/https=notorious-stand-in.desktop\n" +
          "x-scheme-handler/mailto=notorious-stand-in.desktop\n",
      );
      const addresses = ["https://example.com/a?b=c&d=e;f=$(id)", "mailto:sam@example.com"];
      // The flags the Linux build is made with (tools/desktopApp.ts, which its own test holds to
      // GIO_LIBRARIES): the host holds GIO and `--allow-run`, and the worker is handed GIO alone.
      const output = await new Deno.Command(Deno.execPath(), {
        args: [
          "run",
          "--node-modules-dir=manual",
          "--allow-read",
          "--allow-write",
          "--allow-env",
          "--allow-sys=hostname",
          `--allow-ffi=${GIO_LIBRARIES.join(",")}`,
          "--allow-run",
          "--allow-net",
          new URL("./fixtures/linkWorkerChild.ts", import.meta.url).href,
          ...addresses,
          "javascript:alert(1)",
        ],
        env: standInEnvironment(home, config),
        stdout: "piped",
        stderr: "piped",
      }).output();
      const said = new TextDecoder().decode(output.stderr).slice(0, 800);
      const report = JSON.parse(
        new TextDecoder().decode(output.stdout).trim().split("\n").at(-1) ?? "",
      );
      // No folder dialog on Linux, and links open; a scheme that is no web page is refused by name.
      assertEquals(report.folderDialog, false, said);
      assertEquals(report.links, true, said);
      assertEquals(report.outcomes.slice(0, 2), [true, true], said);
      assertEquals(typeof report.outcomes[2], "string", "the third was refused, not opened");
      // The handlers run side by side and after the call returns, so wait for both lines.
      let lines: string[] = [];
      for (let tries = 0; tries < 100 && lines.length < addresses.length; tries++) {
        lines = await linesWritten(received);
        if (lines.length < addresses.length) {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      }
      assertEquals(lines.sort(), [...addresses].sort());
    } finally {
      await Deno.remove(home, { recursive: true });
    }
  },
});
