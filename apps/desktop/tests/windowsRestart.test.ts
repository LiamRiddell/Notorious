/**
 * @module
 * Windows starting Notorious again (#1276, ADR-0325): `--restarted` read exactly, the restart
 * file compared and written, a loop refused for two minutes, only the app as built registering,
 * and a clean quit taking the registration back. Fault injection breaks the registrar and the
 * folder many times; a start always goes on.
 */
import { assertEquals } from "@std/assert";
import { join } from "@std/path";
import {
  NOT_RESTARTED,
  registersRestart,
  RESTART_FILE,
  RESTART_LOOP_MS,
  RESTARTED_ARGUMENT,
  restartLoop,
  type RestartRegistrar,
  RestartRegistration,
  startedByWindows,
  takeRestart,
  WINDOWS_RESTART_AFTER_MS,
} from "../windowsRestart.ts";
import { failFastForRestart } from "@notorious/shell";
import { UnexpectedError } from "@notorious/validation/errors";
import { routeErrorLog } from "@notorious/validation/errorReports";

/**
 * A stand-in Restart Manager that keeps what it was asked and answers `answer`.
 */
function registrar(answer: () => boolean = () => true): RestartRegistrar & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    register: (line) => {
      calls.push(`register ${line}`);
      return answer();
    },
    unregister: () => {
      calls.push("unregister");
      return true;
    },
  };
}

/**
 * A clock the tests move by hand: each wait is kept until `run` fires it.
 */
function handClock(): {
  wait: (run: () => void, ms: number) => () => void;
  waits: { run: () => void; ms: number; canceled: boolean }[];
} {
  const waits: { run: () => void; ms: number; canceled: boolean }[] = [];
  return {
    waits,
    wait: (run, ms) => {
      const entry = { run, ms, canceled: false };
      waits.push(entry);
      return () => {
        entry.canceled = true;
      };
    },
  };
}

Deno.test("restart: --restarted is read exactly, never a look-alike", () => {
  assertEquals(startedByWindows([RESTARTED_ARGUMENT]), true);
  assertEquals(startedByWindows(["C:\\Vaults\\Mine", "--restarted"]), true);
  for (
    const other of [
      [],
      ["--Restarted"],
      ["\u2014restarted"],
      ["--restarted "],
      ["--restarted=1"],
      ["-restarted"],
      ["--re\u200bstarted"],
    ]
  ) {
    assertEquals(startedByWindows(other), false, JSON.stringify(other));
  }
  // Past the first 32 arguments nothing is read.
  assertEquals(startedByWindows([...Array(32).fill("x"), RESTARTED_ARGUMENT]), false);
});

Deno.test("restart: two restarts inside two minutes are a loop, either way round the clock", () => {
  const now = Date.parse("2026-10-30T12:00:00.000Z");
  assertEquals(restartLoop(now - 1, now), true);
  assertEquals(restartLoop(now - RESTART_LOOP_MS + 1, now), true);
  assertEquals(restartLoop(now - RESTART_LOOP_MS, now), false);
  assertEquals(restartLoop(now + 1_000, now), true, "a clock set back still reads as close");
  assertEquals(restartLoop(now + 3_600_000, now), false);
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assertEquals(restartLoop(bad, now), false);
    assertEquals(restartLoop(now, bad), false);
  }
});

Deno.test("restart: a start compares with the last restart and writes its own time", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-restart-" });
  try {
    const first = new Date("2026-10-30T12:00:00.000Z");
    // A start the person made reads and writes nothing.
    assertEquals(takeRestart(folder, [], first), NOT_RESTARTED);
    assertEquals(await Deno.stat(join(folder, RESTART_FILE)).catch(() => null), null);
    assertEquals(takeRestart(folder, [RESTARTED_ARGUMENT], first), {
      restarted: true,
      loop: false,
    });
    assertEquals(await Deno.readTextFile(join(folder, RESTART_FILE)), first.toISOString());
    // A minute later: a loop.
    const second = new Date(first.getTime() + 60_000);
    assertEquals(takeRestart(folder, [RESTARTED_ARGUMENT], second), {
      restarted: true,
      loop: true,
    });
    // A start the person made in between does not hide the loop that follows.
    assertEquals(takeRestart(folder, [], new Date(second.getTime() + 1_000)), NOT_RESTARTED);
    const third = new Date(second.getTime() + 90_000);
    assertEquals(takeRestart(folder, [RESTARTED_ARGUMENT], third).loop, true);
    // Three minutes on: no loop.
    const fourth = new Date(third.getTime() + 180_000);
    assertEquals(takeRestart(folder, [RESTARTED_ARGUMENT], fourth).loop, false);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("restart: a damaged, oversized or hostile restart file is no restart before", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-restart-" });
  const now = new Date("2026-10-30T12:00:00.000Z");
  try {
    for (
      const text of [
        "",
        "not a time",
        `${now.toISOString()}${" ".repeat(100)}`,
        "x".repeat(1_000_000),
        "__proto__",
        "<script>alert(1)</script>",
        "\u202e2026-10-30T12:00:00.000Z",
      ]
    ) {
      await Deno.writeTextFile(join(folder, RESTART_FILE), text);
      assertEquals(takeRestart(folder, [RESTARTED_ARGUMENT], now).loop, false, text.slice(0, 30));
      assertEquals(await Deno.readTextFile(join(folder, RESTART_FILE)), now.toISOString());
    }
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("restart: a folder that cannot hold the file still starts, as restarted", async () => {
  const gone = await Deno.makeTempDir({ prefix: "notorious-restart-" });
  await Deno.remove(gone);
  assertEquals(takeRestart(gone, [RESTARTED_ARGUMENT]), { restarted: true, loop: false });
  // The file's name taken by a folder: read as none, and the write refused quietly.
  const odd = await Deno.makeTempDir({ prefix: "notorious-restart-" });
  try {
    await Deno.mkdir(join(odd, RESTART_FILE));
    for (let start = 0; start < 20; start++) {
      assertEquals(takeRestart(odd, [RESTARTED_ARGUMENT]), { restarted: true, loop: false });
    }
  } finally {
    await Deno.remove(odd, { recursive: true });
  }
});

Deno.test("restart: only the app as built on Windows registers", () => {
  const built = {
    os: "windows",
    development: false,
    measuring: false,
    executable: "C:\\Program Files\\Notorious\\notorious.exe",
  };
  assertEquals(registersRestart(built), true);
  assertEquals(registersRestart({ ...built, os: "linux" }), false);
  assertEquals(registersRestart({ ...built, os: "darwin" }), false);
  assertEquals(registersRestart({ ...built, development: true }), false);
  assertEquals(registersRestart({ ...built, measuring: true }), false);
  assertEquals(registersRestart({ ...built, executable: null }), false);
  for (const deno of ["C:\\Users\\Sam\\.deno\\bin\\deno.exe", "C:/tools/DENO.EXE", "deno"]) {
    assertEquals(registersRestart({ ...built, executable: deno }), false, deno);
  }
  for (const odd of ["C:\\", "", ".exe", "C:\\Notorious\\notorious"]) {
    assertEquals(registersRestart({ ...built, executable: odd }), false, odd);
  }
});

Deno.test("restart: work the app cannot stop restarts it only where Windows will (ADR-0451)", () => {
  const ended: string[] = [];
  const windows = {
    ...registrar(),
    failFast: () => {
      ended.push("fail fast");
      return true;
    },
  };
  const registration = new RestartRegistration(windows, handClock().wait);
  // Not registered yet: Windows would not start it again, so nothing is ended.
  assertEquals(registration.restartApp(WINDOWS_RESTART_AFTER_MS), false);
  registration.start({ restarted: false, loop: false });
  // Younger than Windows' minute: the same.
  assertEquals(registration.restartApp(WINDOWS_RESTART_AFTER_MS - 1), false);
  assertEquals(ended, []);
  assertEquals(registration.restartApp(WINDOWS_RESTART_AFTER_MS), true);
  assertEquals(ended, ["fail fast"]);
  // After a clean quit nothing is ended, and a registrar that cannot end the process says so.
  registration.stop();
  assertEquals(registration.restartApp(WINDOWS_RESTART_AFTER_MS * 2), false);
  const without = new RestartRegistration(registrar(), handClock().wait);
  without.start({ restarted: false, loop: false });
  assertEquals(without.restartApp(WINDOWS_RESTART_AFTER_MS), false);
  // A failed restart answers false, and the core is left stopped instead.
  const failing = new RestartRegistration(
    { ...registrar(), failFast: () => false },
    handClock().wait,
  );
  failing.start({ restarted: false, loop: false });
  assertEquals(failing.restartApp(WINDOWS_RESTART_AFTER_MS), false);
});

Deno.test("restart: fail fast through a stand-in kernel32 ends the process only when it can", () => {
  const calls: string[] = [];
  const api = {
    register: () => 0,
    unregister: () => 0,
    failFast: () => void calls.push("RaiseFailFastException"),
  };
  assertEquals(failFastForRestart(api), true);
  assertEquals(calls, ["RaiseFailFastException"]);
  assertEquals(failFastForRestart(null), false);
  assertEquals(failFastForRestart({ register: () => 0, unregister: () => 0 }), false);
  const restore = routeErrorLog(() => {});
  try {
    const throwing = {
      ...api,
      failFast: () => {
        throw new UnexpectedError({ code: "unexpected", message: "no symbol", part: "shell" });
      },
    };
    assertEquals(failFastForRestart(throwing), false);
  } finally {
    restore();
  }
});

Deno.test("restart: a start registers at once, and a clean quit takes it back", () => {
  const windows = registrar();
  const registration = new RestartRegistration(windows, handClock().wait);
  registration.start({ restarted: false, loop: false });
  assertEquals(registration.registered, true);
  // A second start asks nothing more.
  registration.start({ restarted: true, loop: false });
  registration.stop();
  assertEquals(registration.registered, false);
  assertEquals(windows.calls, ["register --restarted", "unregister"]);
  // Stopped is stopped: nothing registers after a quit.
  registration.start({ restarted: false, loop: false });
  registration.stop();
  assertEquals(windows.calls, ["register --restarted", "unregister"]);
});

Deno.test("restart: a loop waits two minutes before Windows is asked, and a quit ends the wait", () => {
  const windows = registrar();
  const clock = handClock();
  const registration = new RestartRegistration(windows, clock.wait);
  registration.start({ restarted: true, loop: true });
  assertEquals([registration.registered, windows.calls.length], [false, 0]);
  assertEquals(clock.waits.map((wait) => wait.ms), [RESTART_LOOP_MS]);
  clock.waits[0]?.run();
  assertEquals(registration.registered, true);
  assertEquals(windows.calls, ["register --restarted"]);
  // A quit inside the wait cancels it and registers nothing.
  const other = registrar();
  const otherClock = handClock();
  const quitting = new RestartRegistration(other, otherClock.wait);
  quitting.start({ restarted: true, loop: true });
  quitting.stop();
  assertEquals(otherClock.waits[0]?.canceled, true);
  otherClock.waits[0]?.run();
  assertEquals([quitting.registered, other.calls], [false, []]);
});

Deno.test("restart: a Restart Manager that refuses again and again never stops a start", () => {
  // Fault injection: every third answer refused, every fifth thrown away as a failure.
  let calls = 0;
  const flaky = registrar(() => ++calls % 3 !== 0);
  for (let start = 0; start < 60; start++) {
    const registration = new RestartRegistration(flaky, handClock().wait);
    registration.start({ restarted: start % 2 === 0, loop: false });
    assertEquals(registration.registered, calls % 3 !== 0);
    registration.stop();
  }
  // Only a registration that was taken is taken back.
  const unregisters = flaky.calls.filter((call) => call === "unregister").length;
  assertEquals(unregisters, 40);
});
