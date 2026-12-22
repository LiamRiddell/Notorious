/**
 * @module
 * A Code Mode child process holds no permission (ADR-0490): started the way the loader starts one,
 * it cannot read or write a file, open or reach a socket, read the environment, start a process,
 * load a library, ask the system or end another process, and a child that was started with every
 * permission, as the packaged app's is, holds none once it has run its first line. The loader
 * also reads the states the real child reports, and refuses one that holds any.
 */
import { assert, assertEquals } from "@std/assert";
import { childCommand, StartedIsolate } from "../module.ts";
import { childUnderTest, packagedApp } from "./childFixtures.ts";

const PROBE = new URL("./standIns/permissionProbe.ts", import.meta.url);

/**
 * What the probe reported: each attempt's refusal, and the permission states around the revoke.
 */
interface Report {
  readonly results: Record<string, string>;
  readonly before: Record<string, string>;
  readonly after: Record<string, string>;
}

/**
 * Runs the probe with `args` and reads what it printed.
 */
async function probe(args: readonly string[]): Promise<Report> {
  const output = await new Deno.Command(Deno.execPath(), {
    args: [...args],
    clearEnv: true,
    env: { DENO_V8_FLAGS: "--max-old-space-size=64" },
    stdout: "piped",
    stderr: "piped",
  }).output();
  const text = new TextDecoder().decode(output.stdout).trim();
  assert(
    text.length > 0,
    `the probe printed nothing: ${new TextDecoder().decode(output.stderr).slice(0, 500)}`,
  );
  return JSON.parse(text);
}

/**
 * Every attempt was refused with `NotCapable`, the error of a withheld permission, and no
 * permission is granted afterwards.
 */
function assertAllRefused(report: Report): void {
  assert(Object.keys(report.results).length > 10);
  for (const [attempt, name] of Object.entries(report.results)) {
    assertEquals(name, "NotCapable", `${attempt} was ${name}`);
  }
  assertEquals(Object.values(report.after).filter((state) => state === "granted"), []);
}

Deno.test("child permissions: a child started with no permission flag can do nothing", async () => {
  const command = childCommand(Deno.execPath(), PROBE, undefined, ["plain", "4"]);
  const report = await probe(command.args);
  assertEquals(Object.values(report.before).filter((state) => state === "granted"), []);
  assertAllRefused(report);
});

Deno.test("child permissions: a child started with every permission holds none after its first line", async () => {
  const command = childCommand(Deno.execPath(), PROBE, undefined, ["revoked", "4"]);
  const args = [...command.args];
  // The packaged app's child starts with the app's own permissions (tools/desktopApp.ts), less
  // the libraries it loads by path: reading, writing, the environment, running and the network.
  args.splice(1, 0, "--allow-read", "--allow-write", "--allow-env", "--allow-run", "--allow-net");
  const report = await probe(args);
  assert(Object.values(report.before).some((state) => state === "granted"), "it started with some");
  assertAllRefused(report);
});

Deno.test("child permissions: the real child reports every permission withheld, and the loader checks it", async () => {
  const host = await StartedIsolate.start();
  try {
    assert(host.startMs >= 0);
  } finally {
    host.stop();
  }
});

Deno.test({
  name:
    "child permissions: the packaged app's child reports every permission withheld, and the loader checks it",
  // Run only when asked to, against the built app (NOTORIOUS_PACKAGED_APP): the release smoke.
  ignore: packagedApp() === undefined,
  fn: async () => {
    const command = childUnderTest();
    assert(command !== undefined);
    const host = await StartedIsolate.start({ command, readyMs: 60_000 });
    try {
      assert(host.startMs >= 0);
    } finally {
      host.stop();
    }
  },
});
