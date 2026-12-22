import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from "@std/assert";
import { join } from "@std/path";
import { startFeedbackServer } from "../server.ts";
import { ArgumentError, ConflictError } from "@notorious/validation/errors";
import { flagValue, positionals, readPort, readStatusFlag, runCommand, USAGE } from "../cli.ts";
import { capture, temporaryStore } from "./fixtures.ts";

async function run(args: string[], store: Awaited<ReturnType<typeof temporaryStore>>["store"]) {
  const lines: string[] = [];
  await runCommand(args, {
    store,
    print: (line) => lines.push(line),
    signal: new AbortController().signal,
  });
  return lines;
}

Deno.test("cli: list, show, claim, fix, reopen and dismiss walk an item through", async () => {
  const { store, done } = await temporaryStore();
  try {
    const { id } = await store.add(capture("Make it bigger"));
    assertStringIncludes((await run(["list"], store))[0] ?? "", "open");
    assertStringIncludes((await run(["show", id], store)).join("\n"), '"Make it bigger"');
    assertStringIncludes((await run(["claim", id, "agent"], store))[0] ?? "", "claimed #1");
    assertEquals((await run(["list", "--status", "claimed"], store)).length, 1);
    assertEquals(await run(["list", "--status", "open"], store), ["no feedback items"]);
    assertStringIncludes((await run(["fix", id, "done"], store))[0] ?? "", "the page will reload");
    assertStringIncludes((await run(["reopen", id, "still wrong"], store))[0] ?? "", "reopened");
    assertStringIncludes((await run(["dismiss", id], store))[0] ?? "", "dismissed");
  } finally {
    await done();
  }
});

Deno.test("cli: mistakes are refused with words, never a crash", async () => {
  const { store, done } = await temporaryStore();
  try {
    const { id } = await store.add(capture());
    await assertRejects(() => run(["claim", id], store), ArgumentError, "who");
    await assertRejects(() => run(["claim", id, "  "], store), ArgumentError);
    await assertRejects(() => run(["fix", id, ""], store), ArgumentError, "note");
    await assertRejects(() => run(["fix", id, "done"], store), ConflictError);
    await assertRejects(() => run(["list", "--status", "bogus"], store), ArgumentError);
    await assertRejects(() => run(["show", "../../etc/passwd"], store), ArgumentError);
    await assertRejects(() => run(["frobnicate"], store), ArgumentError);
    await assertRejects(() => run([], store), ArgumentError);
    // Two agents at the command: the second is told who has it.
    await run(["claim", id, "first"], store);
    await assertRejects(() => run(["claim", id, "second"], store), ConflictError, `"first"`);
  } finally {
    await done();
  }
});

Deno.test("cli: status says no server runs when none does", async () => {
  const { store, done } = await temporaryStore();
  try {
    assertStringIncludes((await run(["status"], store))[0] ?? "", "no feedback server");
  } finally {
    await done();
  }
});

Deno.test("cli: argument helpers", () => {
  assertEquals(flagValue(["--status", "open"], "--status"), "open");
  assertEquals(flagValue(["a"], "--status"), undefined);
  assertEquals(positionals(["id", "--status", "open", "--new-only", "note"]), ["id", "note"]);
  assertEquals(readStatusFlag("fixed"), "fixed");
  assert(USAGE.includes("watch"));
});

Deno.test("cli: a port is a whole number a person may bind, never NaN or a path", () => {
  assertEquals(readPort("47410"), 47410);
  for (
    const bad of [
      "",
      "abc",
      "NaN",
      "1023",
      "65536",
      "-1",
      "47410.5",
      "1e4",
      "0x1f90",
      " 4000",
      "../4000",
    ]
  ) {
    assertThrows(() => readPort(bad), ArgumentError, "--port");
  }
});

Deno.test("cli: serve says a server already runs and starts no second one, so the session file is kept", async () => {
  const { store, root, done } = await temporaryStore();
  const running = await startFeedbackServer({ root });
  try {
    const before = await Deno.readTextFile(join(root, "session.json"));
    const lines = await run(["serve", "--port", "48123"], store);
    assertStringIncludes(lines[0] ?? "", `already runs at ${running.url}`);
    assertEquals(await Deno.readTextFile(join(root, "session.json")), before);
    await assertRejects(() => run(["serve", "--port", "nope"], store), ArgumentError);
  } finally {
    await running.close();
    await done();
  }
});
