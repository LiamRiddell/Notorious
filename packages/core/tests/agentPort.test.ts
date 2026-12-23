/**
 * @module
 * The port the agent endpoint opens on (#4015, ADR-0684): the candidates it tries in order, the
 * remembered fallback read from the app data folder (and refused when the file is not what this
 * writes), the write that keeps the last good port, and the opening that passes over a port held
 * by another program and nothing else. Hostile: a port file holding prototype words, huge,
 * out-of-range or fractional numbers, a folder in its place, and a start with every port taken.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  AGENT_PORT_FILE,
  FALLBACK_SPAN,
  openOnFirstFreePort,
  portCandidates,
  readFallbackPort,
  rememberFallbackPort,
} from "../src/agentPort.ts";

/**
 * Runs `body` with a scratch folder, which is removed after.
 */
async function inFolder(body: (folder: string) => Promise<void>): Promise<void> {
  const folder = await Deno.makeTempDir({ prefix: "notorious-agent-port-" });
  try {
    await body(folder);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
}

/**
 * Writes `text` as the port file in `folder` and answers its path.
 */
async function portFile(folder: string, text: string): Promise<string> {
  const file = join(folder, AGENT_PORT_FILE);
  await Deno.writeTextFile(file, text);
  return file;
}

Deno.test("agent port: the candidates are the usual port, the remembered one, the next span, then any", () => {
  const candidates = portCandidates(47_321, 50_000);
  assertEquals(candidates.slice(0, 3), [47_321, 50_000, 47_322]);
  assertEquals(candidates.length, 1 + 1 + FALLBACK_SPAN + 1);
  assertEquals(candidates.at(-1), 0, "the system's own choice comes last");
  assertEquals(new Set(candidates).size, candidates.length, "no port is tried twice");
});

Deno.test("agent port: with nothing remembered the next free port above follows the usual one", () => {
  assertEquals(portCandidates(47_321, null).slice(0, 3), [47_321, 47_322, 47_323]);
});

Deno.test("agent port: a remembered port inside the span is not tried twice", () => {
  const candidates = portCandidates(47_321, 47_325);
  assertEquals(candidates.slice(0, 3), [47_321, 47_325, 47_322]);
  assertEquals(candidates.filter((port) => port === 47_325).length, 1);
});

Deno.test("agent port: a usual port of 0 is the system's choice and has no fallback", () => {
  assertEquals(portCandidates(0, 50_000), [0]);
});

Deno.test("agent port: boundary: ports above 65,535 are left out near the top", () => {
  const candidates = portCandidates(65_530, null);
  assertEquals(candidates, [65_530, 65_531, 65_532, 65_533, 65_534, 65_535, 0]);
  assertEquals(portCandidates(65_535, null), [65_535, 0]);
});

Deno.test("agent port: hostile: a remembered port out of range is not a candidate", () => {
  for (const remembered of [-1, 0, 65_536, 1e9, Number.NaN]) {
    const candidates = portCandidates(47_321, remembered);
    assertEquals(candidates[1], 47_322, `${remembered} is left out`);
  }
});

Deno.test("agent port: the port written is read back, and the usual port is never a fallback", async () => {
  await inFolder(async (folder) => {
    const file = join(folder, AGENT_PORT_FILE);
    assertEquals(await readFallbackPort(file, 47_321), null, "no file yet");
    await rememberFallbackPort(file, 47_330);
    assertEquals(await readFallbackPort(file, 47_321), 47_330);
    assertEquals(await readFallbackPort(file, 47_330), null, "the usual port is not a fallback");
    await rememberFallbackPort(file, 47_331);
    assertEquals(await readFallbackPort(file, 47_321), 47_331, "the newer port replaces it");
    const left = [...Deno.readDirSync(folder)].map((entry) => entry.name);
    assertEquals(left, [AGENT_PORT_FILE], "the write leaves nothing beside the file");
  });
});

Deno.test("agent port: hostile: a file that is not what this writes reads as none", async () => {
  // Each text is not `{"port": n}` with a usable n, or has a prototype word for a key.
  const refused = [
    "",
    "not json",
    "null",
    "[]",
    "47330",
    '{"port":"47330"}',
    '{"port":0}',
    '{"port":65536}',
    '{"port":-5}',
    '{"port":1.5}',
    '{"port":1e999}',
    '{"port":null}',
    '{"other":47330}',
    '{"__proto__":{"port":47330}}',
    "\uFEFF\u0000{",
  ];
  for (const word of PROTOTYPE_WORDS) refused.push(JSON.stringify({ [word]: 47_330 }));
  await inFolder(async (folder) => {
    for (const text of refused) {
      const file = await portFile(folder, text);
      assertEquals(await readFallbackPort(file, 47_321), null, `refused: ${text.slice(0, 40)}`);
    }
  });
});

Deno.test("agent port: hostile: a file past the size limit is not read, a folder is not a file", async () => {
  await inFolder(async (folder) => {
    const padded = await portFile(folder, `{"port":47330,"pad":"${"x".repeat(4_096)}"}`);
    assertEquals(await readFallbackPort(padded, 47_321), null, "too large to be ours");
    await Deno.remove(padded);
    await Deno.mkdir(padded);
    assertEquals(await readFallbackPort(padded, 47_321), null, "a folder is no port");
  });
});

Deno.test("agent port: hostile: reading and writing leave the built-in prototypes alone", async () => {
  await expectPrototypeUntouched(async () => {
    await inFolder(async (folder) => {
      const file = await portFile(folder, '{"port":47330,"__proto__":{"polluted":true}}');
      await readFallbackPort(file, 47_321);
      await rememberFallbackPort(file, 47_340);
    });
  });
});

Deno.test("agent port: a write that cannot be made is logged, never thrown, and the old port stays", async () => {
  await inFolder(async (folder) => {
    const file = join(folder, AGENT_PORT_FILE);
    await rememberFallbackPort(file, 47_330);
    // A folder where the temporary file goes: the write fails, as a full disk would.
    await Deno.mkdir(`${file}.writing`);
    await rememberFallbackPort(file, 47_331);
    assertEquals(await readFallbackPort(file, 47_321), 47_330, "the last good port is kept");
    await rememberFallbackPort(join(folder, "missing", AGENT_PORT_FILE), 47_332);
  });
});

Deno.test("agent port: the first port that can be listened on is the one used", () => {
  const tried: number[] = [];
  const opened = openOnFirstFreePort([1, 2, 3], (port) => {
    tried.push(port);
    if (port < 3) throw new Deno.errors.AddrInUse("held");
    return `on ${port}`;
  });
  assertEquals(opened, "on 3");
  assertEquals(tried, [1, 2, 3]);
});

Deno.test("agent port: every port held answers null", () => {
  const opened = openOnFirstFreePort([1, 2], () => {
    throw new Deno.errors.AddrInUse("held");
  });
  assertEquals(opened, null);
  assertEquals(openOnFirstFreePort([], () => "never"), null);
});

Deno.test("agent port: a port the system keeps back or that is not an address here is passed over", () => {
  const failures = [
    new Deno.errors.PermissionDenied("reserved"),
    new Deno.errors.AddrNotAvailable("no such address"),
  ];
  for (const failure of failures) {
    let calls = 0;
    const opened = openOnFirstFreePort([1, 2], () => {
      if (calls++ === 0) throw failure;
      return "second";
    });
    assertEquals(opened, "second");
  }
});

Deno.test("agent port: any other failure is thrown on, not passed over", async () => {
  let calls = 0;
  await assertRejects(() =>
    Promise.resolve().then(() =>
      openOnFirstFreePort([1, 2], () => {
        calls++;
        throw new TypeError("a bug, not a held port");
      })
    ), TypeError);
  assertEquals(calls, 1, "the next port was not tried after a failure that is not a held port");
});

/**
 * The port a listener on this computer holds.
 */
function portHeld(listener: Deno.Listener): number {
  const { addr } = listener;
  assert(addr.transport === "tcp", "a listener on a port");
  return addr.port;
}

Deno.test("agent port: a real listener on the first port leaves the next one to open", () => {
  const holder = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  try {
    const held = portHeld(holder);
    const opened = openOnFirstFreePort(
      [held, 0],
      (port) => Deno.listen({ hostname: "127.0.0.1", port }),
    );
    assert(opened !== null);
    const port = portHeld(opened);
    opened.close();
    assert(port !== held, "it did not open on the held port");
  } finally {
    holder.close();
  }
});
