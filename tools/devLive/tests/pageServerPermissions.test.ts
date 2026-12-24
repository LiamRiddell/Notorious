import { assert, assertEquals, assertFalse, assertNotEquals } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import { PAGE_SERVER_PERMISSIONS } from "../../pageLive.ts";

import { removeWithRetry } from "#test-kit";
/**
 * The permission flags of the page server's tasks: ADR-0532 gives the chat's stream worker one
 * system reading, `hostname`, which a worker can only hold if its parent does, so the server that
 * starts the real core on the development page holds the same single reading the packaged app does.
 */
const ROOT = fromFileUrl(new URL("../../../", import.meta.url));

/**
 * The tasks of the root `deno.json` that start `tools/pageDev.ts`, by name, with their commands.
 */
async function pageServerTasks(): Promise<ReadonlyMap<string, string>> {
  const config: unknown = JSON.parse(await Deno.readTextFile(`${ROOT}deno.json`));
  const tasks: unknown = Reflect.get(Object(config), "tasks");
  const found = new Map<string, string>();
  for (const [name, command] of Object.entries(Object(tasks))) {
    if (typeof command === "string" && command.includes("tools/pageDev.ts")) {
      found.set(name, command);
    }
  }
  return found;
}

Deno.test("page server: every task that runs pageDev.ts grants the host name and nothing wider in sys", async () => {
  const tasks = await pageServerTasks();
  assert(tasks.size > 0, "a task starts the page server");
  for (const [name, command] of tasks) {
    const flags = command.split(/\s+/).filter((word) => word.startsWith("--allow-sys"));
    assertEquals(flags, ["--allow-sys=hostname"], `${name} grants exactly the host name`);
  }
});

Deno.test("page server: the live server starts pageDev.ts with the host name and no wider sys or run", () => {
  assert(PAGE_SERVER_PERMISSIONS.includes("--allow-sys=hostname"));
  const sys = PAGE_SERVER_PERMISSIONS.filter((flag) => flag.startsWith("--allow-sys"));
  assertEquals(sys, ["--allow-sys=hostname"]);
  // The server starts no program, so it holds no run permission in any form, an empty list included.
  assertEquals(PAGE_SERVER_PERMISSIONS.filter((flag) => flag.startsWith("--allow-run")), []);
  assertFalse(PAGE_SERVER_PERMISSIONS.includes("--allow-all"));
  assertFalse(PAGE_SERVER_PERMISSIONS.includes("-A"));
});

Deno.test("page server: a process with these flags is refused when it starts a program", async () => {
  const probe = `
    const state = (command) => Deno.permissions.querySync({ name: "run", command }).state;
    let started = "started";
    try {
      await new Deno.Command("git", { args: ["--version"], stdout: "null", stderr: "null" }).output();
    } catch (error) {
      started = error instanceof Deno.errors.NotCapable ? "refused" : "failed";
    }
    console.log(JSON.stringify({ git: state("git"), deno: state("deno"), any: state(), started }));
  `;
  const folder = await Deno.makeTempDir({ prefix: "page-permissions-" });
  const script = join(folder, "probe.ts");
  await Deno.writeTextFile(script, probe);
  const output = await new Deno.Command(Deno.execPath(), {
    // The whole set the server runs with, so a flag added later that lets a program run shows here.
    args: ["run", "--no-prompt", ...PAGE_SERVER_PERMISSIONS, script],
    stdout: "piped",
    stderr: "piped",
  }).output().finally(() => removeWithRetry(folder));
  assertEquals(output.code, 0, new TextDecoder().decode(output.stderr));
  const states: unknown = JSON.parse(new TextDecoder().decode(output.stdout));
  for (const name of ["git", "deno", "any"]) {
    assertNotEquals(Reflect.get(Object(states), name), "granted", `${name} stays refused`);
  }
  assertEquals(Reflect.get(Object(states), "started"), "refused");
});

Deno.test("page server: a process with these flags can read the host name for a worker and no other system value", async () => {
  const probe = `
    const state = (kind) => Deno.permissions.querySync({ name: "sys", kind }).state;
    console.log(JSON.stringify({
      hostname: state("hostname"),
      osRelease: state("osRelease"),
      networkInterfaces: state("networkInterfaces"),
      loadavg: state("loadavg"),
      uid: state("uid"),
    }));
  `;
  const sysFlags = PAGE_SERVER_PERMISSIONS.filter((flag) => flag.startsWith("--allow-sys"));
  const folder = await Deno.makeTempDir({ prefix: "page-permissions-" });
  const script = join(folder, "probe.ts");
  await Deno.writeTextFile(script, probe);
  const output = await new Deno.Command(Deno.execPath(), {
    // `deno eval` holds every permission, so the probe is run as a script with only the flags.
    args: ["run", "--no-prompt", ...sysFlags, script],
    stdout: "piped",
    stderr: "piped",
  }).output().finally(() => removeWithRetry(folder));
  assertEquals(output.code, 0, new TextDecoder().decode(output.stderr));
  const states: unknown = JSON.parse(new TextDecoder().decode(output.stdout));
  assertEquals(Reflect.get(Object(states), "hostname"), "granted");
  for (const kind of ["osRelease", "networkInterfaces", "loadavg", "uid"]) {
    // With prompting off, "prompt" is a refusal too: the process would be denied on use.
    assertNotEquals(Reflect.get(Object(states), kind), "granted", `${kind} stays refused`);
  }
});
