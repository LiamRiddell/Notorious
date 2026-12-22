/**
 * The update check (updateCheck.ts, #1203, ADR-0313): while Check for updates is on, the core
 * asks at most once a day for the latest release, says an update is ready only for a release
 * newer than this version, keeps what it found across a restart, stays silent offline or with
 * an answer it refuses, and sends the person to the release's page, built from the version
 * alone. Off, it asks nothing. Through the core, the setting and the page's commands reach it.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import { releasePage } from "@notorious/protocol/releases";
import {
  CHECK_EVERY_MS,
  CHECKED_SETTING,
  FOUND_SETTING,
  newerRelease,
  UpdateCheck,
  type UpdateCheckOptions,
} from "../src/updateCheck.ts";
import type { ReleaseSource } from "../src/releasePort.ts";
import { APP_VERSION } from "../src/appCoreTypes.ts";
import { AppCore } from "../src/appCore.ts";
import type { FolderDialogPort } from "../src/folderDialogPort.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { ask, command } from "../testing.ts";

/**
 * A source that answers each question with the next of `answers` (a value, or an Error to
 * reject with), counting the questions; once they run out it answers the last again.
 */
function sourceOf(
  answers: readonly unknown[],
  available = true,
): ReleaseSource & { asked: number } {
  const source = {
    available,
    asked: 0,
    latest(): Promise<unknown> {
      const answer = answers[Math.min(source.asked, answers.length - 1)];
      source.asked++;
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
    },
  };
  return source;
}

/**
 * What a check needs, with a clock the test moves, the pages it opened and how often it changed.
 */
function optionsOf(source: ReleaseSource, settings = new MemoryAppState(), current = "0.6.0") {
  const clock = { now: Date.UTC(2026, 9, 28, 9) };
  const opened: string[] = [];
  const counts = { changed: 0 };
  const options: UpdateCheckOptions = {
    source,
    settings,
    current,
    open: (page) => {
      opened.push(page);
      return Promise.resolve(true);
    },
    changed: () => void counts.changed++,
    now: () => clock.now,
  };
  return { options, clock, opened, counts, settings };
}

/**
 * Opens a check, runs `run` on it, and closes it, so no timer outlives the test.
 */
async function withCheck(
  options: UpdateCheckOptions,
  allowed: boolean,
  run: (check: UpdateCheck) => Promise<void>,
): Promise<void> {
  const check = await UpdateCheck.open(options, allowed);
  try {
    await run(check);
  } finally {
    await check.close();
  }
}

Deno.test("update check: a newer release makes the update ready, with the page built from it", async () => {
  const source = sourceOf([{ version: "0.7.0" }]);
  const { options, counts, settings } = optionsOf(source);
  await withCheck(options, true, async (check) => {
    await new Promise((resolve) => setTimeout(resolve, 10));
    assertEquals(check.status(), { state: "ready", version: "0.7.0", page: releasePage("0.7.0") });
    assertEquals(source.asked, 1);
    assertEquals(counts.changed, 1);
    assertEquals(await settings.getSetting(FOUND_SETTING), "0.7.0");
  });
});

Deno.test("update check: the same version, an older one or a look-alike is no update", async () => {
  for (const version of ["0.6.0", "0.5.9", "0.0.1", "０.7.0", "0.7.0-beta", "v0.7.0", ""]) {
    const { options, counts } = optionsOf(sourceOf([{ version }]));
    await withCheck(options, true, async (check) => {
      await check.retry();
      assertEquals(check.status(), { state: "none" }, version);
      assertEquals(counts.changed, 0);
    });
  }
});

Deno.test("update check: a downgrade after an update was found leaves the found one", async () => {
  const source = sourceOf([{ version: "0.8.0" }, { version: "0.5.0" }, { version: "0.9.0" }]);
  const { options } = optionsOf(source);
  await withCheck(options, true, async (check) => {
    await check.retry();
    assertEquals(check.status(), { state: "ready", version: "0.8.0", page: releasePage("0.8.0") });
    await check.retry();
    assertEquals(check.status(), { state: "ready", version: "0.8.0", page: releasePage("0.8.0") });
    // A newer release still replaces it.
    await check.retry();
    assertEquals(check.status(), { state: "ready", version: "0.9.0", page: releasePage("0.9.0") });
  });
});

Deno.test("update check: it asks at most once a day, across a restart too", async () => {
  const source = sourceOf([{ version: "0.6.0" }]);
  const { options, clock, settings } = optionsOf(source);
  await withCheck(options, true, async () => {
    await Promise.resolve();
  });
  // The check at the first open ran; a second open within the day does not ask again.
  await new Promise((resolve) => setTimeout(resolve, 10));
  assertEquals(source.asked, 1);
  assertEquals(await settings.getSetting(CHECKED_SETTING), clock.now);
  clock.now += CHECK_EVERY_MS - 1;
  await withCheck(options, true, () => new Promise((resolve) => setTimeout(resolve, 10)));
  assertEquals(source.asked, 1);
  // A day later it asks again.
  clock.now += 1;
  await withCheck(options, true, () => new Promise((resolve) => setTimeout(resolve, 10)));
  assertEquals(source.asked, 2);
});

Deno.test("update check: a clock set back past the last check, or a garbled time, asks again", async () => {
  for (const kept of [Date.UTC(2030, 0, 1), "yesterday", Number.NaN, null, -1]) {
    const settings = new MemoryAppState();
    if (typeof kept === "number" && Number.isFinite(kept)) {
      await settings.setSetting(CHECKED_SETTING, kept);
    } else if (typeof kept === "string") await settings.setSetting(CHECKED_SETTING, kept);
    const source = sourceOf([{ version: "0.6.0" }]);
    const { options } = optionsOf(source, settings);
    await withCheck(options, true, () => new Promise((resolve) => setTimeout(resolve, 10)));
    assertEquals(source.asked, 1, String(kept));
  }
});

Deno.test("update check: off, nothing is ever asked; turned on, it asks at once", async () => {
  const source = sourceOf([{ version: "0.7.0" }]);
  const { options } = optionsOf(source);
  await withCheck(options, false, async (check) => {
    assertEquals(await check.check(), false);
    await check.retry();
    await new Promise((resolve) => setTimeout(resolve, 10));
    assertEquals(source.asked, 0);
    assertEquals(check.status(), { state: "none" });
    check.allow(true);
    await new Promise((resolve) => setTimeout(resolve, 10));
    assertEquals(source.asked, 1);
    assertEquals(check.status().state, "ready");
    // Turned off again, an update already found still shows, and nothing more is asked.
    check.allow(false);
    await check.retry();
    assertEquals(source.asked, 1);
    assertEquals(check.status().state, "ready");
  });
});

Deno.test("update check: offline, or any answer it refuses, says nothing and changes nothing", async () => {
  const answers: unknown[] = [
    new Error("GitHub could not be reached"),
    new Error("GitHub did not answer in time"),
    ...VALUE_EDGES,
    { version: "9".repeat(65) },
    { version: 7 },
    { tag_name: "v9.9.9" },
  ];
  for (const answer of answers) {
    const { options, counts } = optionsOf(sourceOf([answer]));
    await withCheck(options, true, async (check) => {
      assertEquals(await check.check(), false);
      assertEquals(check.status(), { state: "none" });
      assertEquals(counts.changed, 0);
    });
  }
});

Deno.test("update check: a host that cannot ask is never asked and sets no timer", async () => {
  const source = sourceOf([{ version: "0.7.0" }], false);
  const { options } = optionsOf(source);
  await withCheck(options, true, async (check) => {
    assertEquals(await check.check(), false);
    assertEquals(source.asked, 0);
  });
});

Deno.test("update check: the page is built from the version, never from the answer", async () => {
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS) {
      const answer = JSON.parse(
        `{"version":"0.7.0","page":"https://evil.example","${word}":{"version":"9.9.9"}}`,
      );
      const { options, opened } = optionsOf(sourceOf([answer]));
      await withCheck(options, true, async (check) => {
        await check.retry();
        await check.install();
        assertEquals(opened, [releasePage("0.7.0")]);
      });
    }
  });
  assertEquals(newerRelease(Object.create({ version: "9.9.9" }), "0.6.0"), null);
});

Deno.test("update check: install opens the page, and says so when it cannot or there is none", async () => {
  const { options, opened } = optionsOf(sourceOf([{ version: "0.6.0" }, { version: "0.7.0" }]));
  await withCheck(options, true, async (check) => {
    await check.check();
    await assertRejects(() => check.install(), Error, "no update to install");
    assertEquals(opened, []);
    await check.retry();
    await check.install();
    assertEquals(opened, [releasePage("0.7.0")]);
  });
  const refused = { ...options, open: () => Promise.resolve(false) };
  await withCheck(refused, true, async (check) => {
    await check.retry();
    await assertRejects(() => check.install(), Error, "could not be opened");
    assertEquals(check.status().state, "ready", "the update stays ready to try again");
  });
});

Deno.test("update check: closed or turned off while a check runs, its answer is not used", async () => {
  let answer: (value: unknown) => void = () => {};
  const slow: ReleaseSource = {
    available: true,
    latest: () => new Promise((resolve) => answer = resolve),
  };
  const { options, counts } = optionsOf(slow);
  const check = await UpdateCheck.open(options, true);
  await new Promise((resolve) => setTimeout(resolve, 10));
  check.allow(false);
  answer({ version: "0.7.0" });
  await check.close();
  assertEquals(check.status(), { state: "none" });
  assertEquals(counts.changed, 0);
});

Deno.test("update check: a kept update shows after a restart until this version reaches it", async () => {
  const settings = new MemoryAppState();
  await settings.setSetting(FOUND_SETTING, "0.7.0");
  await settings.setSetting(CHECKED_SETTING, Date.UTC(2026, 9, 28, 9));
  const before = optionsOf(sourceOf([{ version: "0.7.0" }]), settings, "0.6.0");
  await withCheck(before.options, false, (check) => {
    assertEquals(check.status(), { state: "ready", version: "0.7.0", page: releasePage("0.7.0") });
    return Promise.resolve();
  });
  // Notorious 0.7.0 runs: the kept update is let go.
  const after = optionsOf(sourceOf([{ version: "0.7.0" }]), settings, "0.7.0");
  await withCheck(after.options, false, (check) => {
    assertEquals(check.status(), { state: "none" });
    return Promise.resolve();
  });
  assertEquals(await settings.getSetting(FOUND_SETTING), null);
  // A kept value that is not a version is let go too.
  await settings.setSetting(FOUND_SETTING, "<script>");
  await withCheck(before.options, false, (check) => {
    assertEquals(check.status(), { state: "none" });
    return Promise.resolve();
  });
  assertEquals(await settings.getSetting(FOUND_SETTING), null);
});

Deno.test("update check: a full disk while keeping the time is silent, never a crash", async () => {
  const settings = new MemoryAppState();
  const full = {
    getSetting: (key: string) => settings.getSetting(key),
    setSetting: () => Promise.reject(new Error("There is not enough space on the disk.")),
  };
  const source = sourceOf([{ version: "0.7.0" }]);
  const { options } = optionsOf(source, settings);
  await withCheck({ ...options, settings: full }, true, async (check) => {
    assertEquals(await check.retry(), undefined);
    assertEquals(check.status(), { state: "none" });
  });
});

Deno.test("newer release: compares with the version running, and refuses one that is not a version", () => {
  assertEquals(newerRelease({ version: "0.10.0" }, "0.9.0")?.version, "0.10.0");
  assertEquals(newerRelease({ version: "0.9.0" }, "0.10.0"), null);
  assertEquals(newerRelease({ version: "1.0.0" }, "not a version"), null);
  assertEquals(newerRelease({ version: "1.0.0", extra: true }, "0.1.0")?.version, "1.0.0");
});

/**
 * A folder dialog that can open links, recording each one.
 */
function linkDialog(opened: string[]): FolderDialogPort {
  return {
    available: true,
    show: () => Promise.resolve(true),
    choose: () => Promise.resolve(null),
    save: () => Promise.resolve(null),
    open: (url) => {
      opened.push(url);
      return Promise.resolve(true);
    },
  };
}

Deno.test("update check through the core: on by default, the snapshot says ready and install opens the page", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-updates-core-" });
  const [major = 0, minor = 0, patch = 0] = APP_VERSION.split(".").map(Number);
  const newer = `${major}.${minor + 1}.${patch}`;
  const source = sourceOf([{ version: newer }]);
  const opened: string[] = [];
  const core = await AppCore.start({
    appState: new MemoryAppState(),
    person: "Sam",
    defaultLocation: join(root, "Documents"),
    folderDialog: linkDialog(opened),
    releases: source,
  }, () => newId());
  const bridge = new PageBridge(core);
  try {
    await new Promise((resolve) => setTimeout(resolve, 20));
    const snapshot = await core.snapshot();
    assertEquals(snapshot.preferences.updates, "on");
    assertEquals(snapshot.update, { state: "ready", version: newer, page: releasePage(newer) });
    await ask(bridge, command("app.update.install", {}));
    assertEquals(opened, [releasePage(newer)]);
    // Turned off, retry asks nothing more.
    await ask(bridge, command("app.preference.set", { name: "updates", value: "off" }));
    await ask(bridge, command("app.update.retry", {}));
    assertEquals(source.asked, 1);
    assertEquals((await core.snapshot()).preferences.updates, "off");
  } finally {
    bridge.close();
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("update check through the core: with no host to ask, no update is ever ready", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-updates-none-" });
  const core = await AppCore.start({
    appState: new MemoryAppState(),
    person: "Sam",
    defaultLocation: join(root, "Documents"),
  }, () => newId());
  try {
    assertEquals((await core.snapshot()).update, { state: "none" });
    assert(APP_VERSION.length > 0);
  } finally {
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
});
