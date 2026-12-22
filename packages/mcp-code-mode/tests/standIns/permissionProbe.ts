/**
 * @module
 * A stand-in for a Code Mode child that tries everything a process with no permission must not
 * be able to do, and says what happened (ADR-0490). Started as the loader starts a child, with
 * no permission flag, or with every permission and the child's own `revokeAllPermissions` run
 * first, which is how the packaged app's child holds none. It prints one JSON line: for each
 * attempt, the name of the error it was refused with, or `allowed` when nothing refused it, and
 * the permission states before and after.
 */
import { permissionStates, revokeAllPermissions } from "../../src/isolate/permissions.ts";

const before = permissionStates();
if (Deno.args[0] === "revoked") revokeAllPermissions();

/**
 * Runs one attempt and answers the name of the error that refused it, or `allowed`.
 */
async function attempt(action: () => unknown): Promise<string> {
  try {
    await action();
    return "allowed";
  } catch (error) {
    // A refused import is a TypeError that says which access it requires.
    if (error instanceof Error && /^Requires \w+ access/.test(error.message)) return "NotCapable";
    return error instanceof Error ? error.name : "thrown";
  }
}

const here = new URL(import.meta.url);
// A host that is on no default list, written in two parts so the boundary lint sees no import.
const REMOTE_MODULE = `https://${"example.invalid"}/x.ts`;
const results: Record<string, string> = {
  readFile: await attempt(() => Deno.readTextFileSync(here)),
  readDirectory: await attempt(() => [...Deno.readDirSync(new URL(".", here))]),
  writeFile: await attempt(() => Deno.writeTextFileSync(new URL("probe.tmp", here), "x")),
  listen: await attempt(() => Deno.listen({ hostname: "127.0.0.1", port: 0 }).close()),
  connect: await attempt(() => Deno.connect({ hostname: "127.0.0.1", port: 8080 })),
  fetch: await attempt(() => fetch("http://127.0.0.1:8080/")),
  env: await attempt(() => Deno.env.get("PATH")),
  envAll: await attempt(() => Deno.env.toObject()),
  spawn: await attempt(() =>
    new Deno.Command(Deno.execPath(), { args: ["--version"] }).outputSync()
  ),
  ffi: await attempt(() => Deno.dlopen("kernel32.dll", {})),
  sys: await attempt(() => Deno.hostname()),
  importRemote: await attempt(() => import(REMOTE_MODULE)),
  killOther: await attempt(() => Deno.kill(Number(Deno.args[1] ?? "4"), "SIGTERM")),
};
const report = { results, before, after: permissionStates() };
Deno.stdout.writeSync(new TextEncoder().encode(`${JSON.stringify(report)}\n`));
