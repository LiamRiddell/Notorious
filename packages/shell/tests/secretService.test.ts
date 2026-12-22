/**
 * The Linux Secret Service adapter (#1462, ADR-0352) over a stand-in `secret-tool` made of a map:
 * the same conformance suite every store passes, and that the secret goes to the tool on its
 * standard input and never in its arguments, that the arguments are fixed words and a checked
 * name, that a computer with no keyring answers one sentence (no program, no bus, no service),
 * and that every other failure is one fixed sentence with the exit code.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { IOError, NotSupportedError } from "@notorious/validation/errors";
import {
  KEYRING_FAILED,
  KEYRING_SERVICE,
  loadSecretServiceCalls,
  NO_KEYRING,
  SECRET_TOOL,
  secretServiceCalls,
  type ToolResult,
  type ToolRunner,
} from "../module.ts";
import { credentialConformance, type StoreUnderTest } from "./credentialConformance.ts";

const nothing = new Uint8Array(0);

/**
 * A `secret-tool` made of a map, recording each call it is asked; `mode` makes it behave as a
 * computer with no keyring or a keyring that refuses.
 */
function standInTool(mode: "works" | "missing" | "no-bus" | "refuses" = "works") {
  // The items by their attribute words, and every call the tool was asked.
  const items = new Map<string, Uint8Array>();
  const calls: { args: readonly string[]; stdin: Uint8Array | null }[] = [];
  const itemOf = (words: readonly string[]) => words.join("\u0000");
  const run: ToolRunner = (args, stdin) => {
    calls.push({ args: [...args], stdin: stdin === null ? null : stdin.slice() });
    if (mode === "missing") return Promise.reject(new Deno.errors.NotFound("secret-tool"));
    if (mode === "no-bus") {
      const stderr = "secret-tool: Cannot autolaunch D-Bus without X11 $DISPLAY";
      return Promise.resolve({ code: 1, stdout: nothing, stderr });
    }
    if (mode === "refuses") return Promise.resolve({ code: 3, stdout: nothing, stderr: "" });
    const [command, ...rest] = args;
    const words = rest.filter((word) => !word.startsWith("--"));
    const result = (code: number, stdout: Uint8Array = nothing): Promise<ToolResult> =>
      Promise.resolve({ code, stdout, stderr: "" });
    if (command === "store") {
      items.set(itemOf(words), stdin === null ? nothing : stdin.slice());
      return result(0);
    }
    if (command === "lookup") {
      const kept = items.get(itemOf(words));
      return kept === undefined ? result(1) : result(0, kept.slice());
    }
    if (command === "clear") return result(items.delete(itemOf(words)) ? 0 : 1);
    return result(2);
  };
  return {
    run,
    items,
    calls,
    plant: (target: string, raw: Uint8Array) =>
      void items.set(itemOf(["service", KEYRING_SERVICE, "target", target]), raw.slice()),
  };
}

function storeUnderTest(): StoreUnderTest {
  const tool = standInTool();
  return {
    calls: secretServiceCalls(tool.run),
    asked: () => tool.calls.length,
    plant: tool.plant,
  };
}

credentialConformance("secret service", storeUnderTest);

const TARGET = "Notorious/model/01JB8Q00000000000000000MD1";

Deno.test("secret service: the secret goes to the tool on its standard input, never in its arguments", async () => {
  const tool = standInTool();
  const calls = secretServiceCalls(tool.run);
  await calls.write(TARGET, "sk-SECRET-VALUE");
  await calls.read(TARGET);
  await calls.remove(TARGET);
  assertEquals(
    tool.calls.map((call) => call.args),
    [
      ["store", "--label=Notorious", "service", KEYRING_SERVICE, "target", TARGET],
      ["lookup", "service", KEYRING_SERVICE, "target", TARGET],
      ["clear", "service", KEYRING_SERVICE, "target", TARGET],
    ],
  );
  assertEquals(new TextDecoder().decode(tool.calls[0]?.stdin ?? nothing), "sk-SECRET-VALUE");
  assertEquals(tool.calls[1]?.stdin, null);
  assert(!JSON.stringify(tool.calls.map((call) => call.args)).includes("SECRET"));
  assertEquals(SECRET_TOOL, "secret-tool");
});

Deno.test("secret service: the secret handed to the tool is zeroed after", async () => {
  // The buffer the tool was handed, kept to look at after the call is done with it.
  const handed: Uint8Array[] = [];
  const tool = standInTool();
  const run: ToolRunner = (args, stdin) => {
    if (stdin !== null) handed.push(stdin);
    return tool.run(args, stdin);
  };
  await secretServiceCalls(run).write(TARGET, "sk-secret-value");
  assertEquals(handed.length, 1);
  assert(handed[0]?.every((byte) => byte === 0), "the buffer that held it is zeroed");
});

Deno.test("secret service: no program, no bus and no service each say there is no keyring", async () => {
  // A program that is not there, and a session with no bus, then the words the tool says without one.
  for (const mode of ["missing", "no-bus"] as const) {
    const calls = secretServiceCalls(standInTool(mode).run);
    for (
      const run of [
        () => calls.write(TARGET, "a-secret"),
        () => calls.read(TARGET),
        () => calls.remove(TARGET),
      ]
    ) {
      const failure = await assertRejects(async () => await run(), NotSupportedError);
      assertEquals(failure.message, NO_KEYRING);
      assertEquals(failure.code, "shell.no-keyring");
    }
  }
  for (
    const words of [
      "The name org.freedesktop.secrets was not provided by any .service files",
      "Failed to connect to the session bus",
      "GDBus.Error:org.freedesktop.DBus.Error.ServiceUnknown: no such interface",
    ]
  ) {
    const run: ToolRunner = () => Promise.resolve({ code: 1, stdout: nothing, stderr: words });
    await assertRejects(
      async () => await secretServiceCalls(run).read(TARGET),
      NotSupportedError,
      NO_KEYRING,
    );
  }
});

Deno.test("secret service: any other refusal is one fixed sentence with the exit code only", async () => {
  const calls = secretServiceCalls(standInTool("refuses").run);
  const failure = await assertRejects(async () => await calls.write(TARGET, "sk-SECRET"), IOError);
  assertEquals(failure.message, KEYRING_FAILED);
  assertEquals(failure.code, "shell.keyring-failed");
  assertEquals(Reflect.get(failure.context ?? {}, "code"), 3);
  assert(!JSON.stringify(failure.context).includes("SECRET"));
});

Deno.test("secret service: nothing kept is the tool's exit code 1 with nothing written, and only that", async () => {
  const unknown: ToolRunner = () => Promise.resolve({ code: 1, stdout: nothing, stderr: "" });
  assertEquals(await secretServiceCalls(unknown).read(TARGET), null);
  await secretServiceCalls(unknown).remove(TARGET);
  const odd: ToolRunner = () =>
    Promise.resolve({ code: 1, stdout: nothing, stderr: "something went wrong" });
  await assertRejects(async () => await secretServiceCalls(odd).remove(TARGET), IOError);
  const wrote: ToolRunner = () =>
    Promise.resolve({ code: 1, stdout: new TextEncoder().encode("x"), stderr: "" });
  await assertRejects(async () => await secretServiceCalls(wrote).read(TARGET), IOError);
});

Deno.test("secret service: nothing is loaded where it is not Linux or the program is not granted", () => {
  const granted = Deno.build.os === "linux" &&
    Deno.permissions.querySync({ name: "run", command: SECRET_TOOL }).state === "granted";
  assertEquals(loadSecretServiceCalls() !== null, granted);
});
