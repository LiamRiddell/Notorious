/**
 * @module
 * Tests for the pure parts of the Code Mode smoke run (#2476): the messages, the reading of a
 * reply and of a run's answer, the test for Code Mode's child process, the walk from the app to
 * what it started, the two process listings, the gateway address and the command line, each with
 * hostile input. Nothing here starts a process.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { ArgumentError } from "@notorious/validation/errors";
import {
  allPassed,
  argumentsOf,
  cancelNotification,
  checkGatewayUrl,
  childrenOfApp,
  descendantsOf,
  endedWithin,
  isChildCommandLine,
  jsonRpcNotification,
  jsonRpcRequest,
  MAX_REPLY_CHARACTERS,
  parseSmokeArguments,
  type ProcessRow,
  readProcessRows,
  readReply,
  readTasklist,
  runOutcome,
  runRequest,
  startedChildren,
  stillRunning,
  strangeChildren,
  verdictLine,
} from "../../smoke/codeModeProtocol.ts";

/**
 * A process row with the fields a test cares about.
 */
function row(processId: number, parentProcessId: number, commandLine: string | null): ProcessRow {
  return { processId, parentProcessId, name: "notorious.exe", commandLine };
}

const CHILD_LINE = '"C:\\app\\notorious.exe" --notorious-code-mode-child';

Deno.test("code mode smoke: requests and notifications are JSON-RPC and refuse an id that is not whole", () => {
  assertEquals(JSON.parse(jsonRpcRequest(7, "tools/list", {})), {
    jsonrpc: "2.0",
    id: 7,
    method: "tools/list",
    params: {},
  });
  assertEquals(JSON.parse(jsonRpcNotification("notifications/initialized")), {
    jsonrpc: "2.0",
    method: "notifications/initialized",
  });
  assertEquals(JSON.parse(runRequest(3, "return 1;")).params, {
    name: "notorious_run",
    arguments: { script: "return 1;" },
  });
  assertThrows(() => jsonRpcRequest(1.5, "x", {}), ArgumentError);
  assertThrows(() => jsonRpcRequest(Number.NaN, "x", {}), ArgumentError);
  assertThrows(() => jsonRpcRequest(2 ** 60, "x", {}), ArgumentError);
});

Deno.test("code mode smoke: a script holding quotes, line breaks and look-alike text stays one value", () => {
  const script = 'return "\\"}\\n{\\"jsonrpc\\":\\"2.0\\""; // \u202e';
  assertEquals(JSON.parse(runRequest(1, script)).params.arguments.script, script);
});

Deno.test("code mode smoke: the cancel notification names the request and the cancel method", () => {
  const message = JSON.parse(cancelNotification(12));
  assertEquals(message.params, { requestId: 12 });
  assertEquals(message.method, `notifications/cancel${"led"}`);
  assertEquals("id" in message, false);
});

Deno.test("code mode smoke: a reply is read from plain JSON or from the last event of a stream", () => {
  assertEquals(readReply('  {"a":1}\n'), { a: 1 });
  assertEquals(readReply('id: 1\nevent: message\ndata: {"a":1}\n\ndata: {"a":2}\n\n'), { a: 2 });
  assertEquals(readReply('data:{"a":3}\r\n\r\n'), { a: 3 });
});

Deno.test("code mode smoke: a reply that is empty, broken, huge or only a comment is refused", () => {
  assertThrows(() => readReply(""), ArgumentError);
  assertThrows(() => readReply("   "), ArgumentError);
  assertThrows(() => readReply("{not json"), ArgumentError);
  assertThrows(() => readReply(": keep alive\n\n"), ArgumentError);
  assertThrows(() => readReply("data: {broken\n\n"), ArgumentError);
  assertThrows(() => readReply(`"${"a".repeat(MAX_REPLY_CHARACTERS)}"`), ArgumentError);
});

Deno.test("code mode smoke: a prototype-named field in a reply is read as data and never as a reply", () => {
  const parsed = readReply('{"__proto__":{"ok":true},"result":{"structuredContent":{"ok":true}}}');
  assertEquals(runOutcome(parsed).ok, true);
  assertEquals("ok" in {}, false, "no prototype was changed");
  assertEquals(runOutcome(readReply('{"__proto__":{"ok":true}}')).errorCode, "unreadable");
});

Deno.test("code mode smoke: a run's answer is read as a success, a typed error or a protocol refusal", () => {
  const success = { result: { structuredContent: { ok: true, returned: 42 } } };
  assertEquals(runOutcome(success), { ok: true, returned: 42, errorCode: null });
  const thrown = {
    result: {
      structuredContent: { ok: false, error: { code: "codemode.script", message: "Error: boom" } },
      isError: true,
    },
  };
  assertEquals(runOutcome(thrown), {
    ok: false,
    returned: undefined,
    errorCode: "codemode.script",
  });
  const refused = { error: { code: -32602, message: "bad arguments" } };
  assertEquals(runOutcome(refused).errorCode, "jsonrpc.-32602");
});

Deno.test("code mode smoke: an answer that is not shaped as a run's never passes", () => {
  for (
    const reply of [null, 7, "ok", [], {}, { result: {} }, { result: { structuredContent: {} } }]
  ) {
    const outcome = runOutcome(reply);
    assertEquals(outcome.ok, false, JSON.stringify(reply));
    assertEquals(outcome.errorCode, "unreadable", JSON.stringify(reply));
  }
  // A failed run that names no code is unreadable, not a pass and not a made-up code.
  assertEquals(
    runOutcome({ result: { structuredContent: { ok: false } } }).errorCode,
    "unreadable",
  );
  // A code far past any real one is refused as unreadable.
  const long = {
    result: { structuredContent: { ok: false, error: { code: "x".repeat(500), message: "" } } },
  };
  assertEquals(runOutcome(long).errorCode, "unreadable");
});

Deno.test("code mode smoke: a command line is the child only when the child argument stands alone", () => {
  assert(isChildCommandLine(CHILD_LINE));
  assert(isChildCommandLine("notorious.exe --notorious-code-mode-child"));
  assert(
    isChildCommandLine(
      '"C:\\Program Files\\Notorious\\notorious.exe" --notorious-code-mode-child',
    ),
  );
  assertEquals(isChildCommandLine('"C:\\app\\notorious.exe"'), false);
  assertEquals(
    isChildCommandLine('"C:\\app\\notorious.exe" --notorious-code-mode-child-extra'),
    false,
  );
  assertEquals(isChildCommandLine("notorious.exe x--notorious-code-mode-child"), false);
  assertEquals(isChildCommandLine('"C:\\--notorious-code-mode-child\\notorious.exe"'), false);
  assertEquals(isChildCommandLine('notorious.exe "--notorious-code-mode-child extra"'), false);
  assertEquals(isChildCommandLine("notorious.exe --NOTORIOUS-CODE-MODE-CHILD"), false);
  assertEquals(isChildCommandLine("notorious.exe \u2014notorious-code-mode-child"), false);
  assertEquals(isChildCommandLine(null), false);
  assertEquals(isChildCommandLine(undefined), false);
  assertEquals(isChildCommandLine(""), false);
});

Deno.test("code mode smoke: a command line is split by quotes and spaces", () => {
  assertEquals(argumentsOf('a  "b c" d""e'), ["a", "b c", "de"]);
  assertEquals(argumentsOf(""), []);
  assertEquals(argumentsOf('""'), [""]);
  assertEquals(argumentsOf('"unclosed quote and more'), ["unclosed quote and more"]);
});

Deno.test("code mode smoke: PowerShell's listing is read as a list or as a single object", () => {
  const one = '{"ProcessId":10,"ParentProcessId":4,"Name":"notorious.exe","CommandLine":"x"}';
  assertEquals(readProcessRows(one), [row(10, 4, "x")]);
  const many =
    `[${one},{"ProcessId":11,"ParentProcessId":10,"Name":"notorious.exe","CommandLine":null}]`;
  assertEquals(readProcessRows(many).map((item) => item.commandLine), ["x", null]);
  assertEquals(readProcessRows(""), []);
  assertEquals(readProcessRows("  \r\n"), []);
});

Deno.test("code mode smoke: a listing that is broken, mistyped or far too long is refused", () => {
  assertThrows(() => readProcessRows("{nope"), ArgumentError);
  assertThrows(() => readProcessRows('[{"ProcessId":"10","ParentProcessId":4,"Name":"a"}]'));
  assertThrows(() => readProcessRows('[{"ProcessId":-1,"ParentProcessId":4,"Name":"a"}]'));
  assertThrows(() => readProcessRows('[{"ProcessId":1.5,"ParentProcessId":4,"Name":"a"}]'));
  assertThrows(() => readProcessRows('[{"ProcessId":1,"ParentProcessId":4}]'));
  assertThrows(() => readProcessRows("[1]"));
  const huge = JSON.stringify(
    Array.from({ length: 20_001 }, (_, id) => ({ ProcessId: id, ParentProcessId: 0, Name: "a" })),
  );
  assertThrows(() => readProcessRows(huge));
});

Deno.test("code mode smoke: the task list is read, its notice skipped and a broken line refused", () => {
  const csv = '"notorious.exe","107668","Console","4","499,072 K"\r\n' +
    '"notorious.exe","80592","Console","4","136,456 K"\r\n';
  assertEquals(readTasklist(csv).map((item) => item.processId), [107668, 80592]);
  assertEquals(
    readTasklist("INFO: No tasks are running which match the specified criteria.\r\n"),
    [],
  );
  assertEquals(readTasklist(""), []);
  assertThrows(() => readTasklist('"notorious.exe","abc","Console"'), ArgumentError);
  assertThrows(() => readTasklist('"notorious.exe","-5"'), ArgumentError);
  assertThrows(() => readTasklist('"","12"'), ArgumentError);
  assertThrows(() => readTasklist('"notorious.exe"'), ArgumentError);
  assertThrows(() => readTasklist('"notorious.exe","99999999999"'), ArgumentError);
});

Deno.test("code mode smoke: descendants are found through every generation and never include the root", () => {
  const rows = [row(1, 0, null), row(2, 1, null), row(3, 2, CHILD_LINE), row(4, 99, CHILD_LINE)];
  assertEquals([...descendantsOf(rows, 1)].sort(), [2, 3]);
  assertEquals(descendantsOf(rows, 50).size, 0);
  assertEquals(descendantsOf([], 1).size, 0);
});

Deno.test("code mode smoke: a listing that loops or names its own parent is walked once and ends", () => {
  const looping = [row(1, 3, null), row(2, 1, null), row(3, 2, null)];
  assertEquals([...descendantsOf(looping, 1)].sort(), [2, 3]);
  assertEquals(descendantsOf([row(5, 5, null)], 5).size, 0);
  assertEquals(descendantsOf([row(5, 5, null)], 6).size, 0);
});

Deno.test("code mode smoke: only the children of this app count, and others are reported apart", () => {
  const rows = [
    row(10, 1, null),
    row(11, 10, CHILD_LINE),
    row(12, 10, '"C:\\app\\notorious.exe" --measure'),
    row(20, 2, CHILD_LINE),
    row(30, 11, CHILD_LINE),
  ];
  assertEquals(childrenOfApp(rows, 10).map((item) => item.processId), [11, 30]);
  assertEquals(strangeChildren(rows, 10).map((item) => item.processId), [20]);
  assertEquals(childrenOfApp([], 10), []);
});

Deno.test("code mode smoke: without command lines the children are the new processes of the image", () => {
  const rows = [
    row(1, 0, null),
    row(2, 0, null),
    row(3, 0, null),
    { ...row(4, 0, null), name: "Other.exe" },
  ];
  const options = {
    appId: 2,
    hasCommandLines: false,
    imageName: "Notorious.EXE",
    before: new Set([1]),
  };
  assertEquals(startedChildren(rows, options).map((item) => item.processId), [3]);
  assertEquals(startedChildren(rows, { ...options, before: new Set([1, 3]) }), []);
  const withLines = [row(2, 1, null), row(3, 2, CHILD_LINE), row(5, 0, CHILD_LINE)];
  assertEquals(
    startedChildren(withLines, { ...options, hasCommandLines: true }).map((item) => item.processId),
    [3],
  );
});

Deno.test("code mode smoke: a process the run saw is still running only while the listing holds it", () => {
  const rows = [row(1, 0, null), row(2, 0, null)];
  assertEquals(stillRunning(new Set([2, 3]), rows), [2]);
  assertEquals(stillRunning(new Set(), rows), []);
  assertEquals(stillRunning(new Set([1]), []), []);
});

Deno.test("code mode smoke: a verdict is one PASS or FAIL line however its detail is written", () => {
  assertEquals(
    verdictLine({ name: "a", passed: true, detail: "42 in 3 ms" }),
    "PASS  a: 42 in 3 ms",
  );
  assertEquals(
    verdictLine({ name: "a", passed: false, detail: "x\r\n\ty  z\n" }),
    "FAIL  a: x y z",
  );
});

Deno.test("code mode smoke: a run ends within its limit only with a real, small, non-negative time", () => {
  assert(endedWithin(0, 10));
  assert(endedWithin(10, 10));
  assertEquals(endedWithin(10.1, 10), false);
  assertEquals(endedWithin(-1, 10), false);
  assertEquals(endedWithin(Number.NaN, 10), false);
  assertEquals(endedWithin(Number.POSITIVE_INFINITY, 10), false);
});

Deno.test("code mode smoke: a run passes only when it checked something and everything passed", () => {
  assertEquals(allPassed([]), false);
  assertEquals(allPassed([{ name: "a", passed: true, detail: "" }]), true);
  assertEquals(
    allPassed([{ name: "a", passed: true, detail: "" }, { name: "b", passed: false, detail: "" }]),
    false,
  );
});

Deno.test("code mode smoke: a key goes only to the gateway on this machine", () => {
  assertEquals(checkGatewayUrl("http://127.0.0.1:47321/mcp").port, "47321");
  for (
    const address of [
      "https://127.0.0.1:47321/mcp",
      "http://localhost:47321/mcp",
      "http://127.0.0.1.evil.example/mcp",
      "http://evil.example/mcp",
      "http://user:secret@127.0.0.1:47321/mcp",
      "http://127.0.0.1:47321/mcp?x=1",
      "http://127.0.0.1:47321/mcp#x",
      "http://127.0.0.1:47321/other",
      "http://127.0.0.1:47321/mcp/",
      "http://[::1]:47321/mcp",
      "not an address",
      "",
    ]
  ) {
    assertThrows(() => checkGatewayUrl(address), ArgumentError, undefined, address);
  }
});

Deno.test("code mode smoke: the command line takes the app once and an optional scratch folder once", () => {
  // The app is named once; a scratch folder is optional and named once.
  assertEquals(parseSmokeArguments(["C:\\app\\notorious.exe"]), {
    executable: "C:\\app\\notorious.exe",
    scratch: null,
  });
  assertEquals(parseSmokeArguments(["--scratch", "C:\\run", "app\\notorious.exe"]), {
    executable: "app\\notorious.exe",
    scratch: "C:\\run",
  });
  for (
    const args of [
      [],
      ["--scratch", "C:\\run"],
      ["notorious.exe", "other.exe"],
      ["notorious.exe", "--scratch"],
      ["notorious.exe", "--scratch", "--other"],
      ["notorious.exe", "--scratch", ""],
      ["notorious.exe", "--scratch", "a", "--scratch", "b"],
      ["notorious.exe", "--unknown"],
      ["notorious.txt"],
      [".exe"],
      ["C:\\app\\.exe"],
      [""],
    ]
  ) {
    assertThrows(() => parseSmokeArguments(args), ArgumentError, undefined, JSON.stringify(args));
  }
});
