/**
 * @module
 * Tests for who holds the agent gateway's port (#3108): the reading of `netstat -ano` text, the
 * refusal that names the other program, and the check that the gateway a key is for is the run's
 * own, each with hostile input. Nothing here starts a process.
 */
import { assert, assertEquals, assertStringIncludes, assertThrows } from "@std/assert";
import type { ProcessRow } from "../../smoke/codeModeProtocol.ts";
import { ArgumentError, InvalidOperationError } from "@notorious/validation/errors";
import {
  holderSentence,
  listenersOf,
  ownIdsOf,
  refuseTakenPort,
  strangersOnPort,
} from "../../smoke/gatewayPort.ts";

const NETSTAT = [
  "Active Connections",
  "",
  "  Proto  Local Address          Foreign Address        State           PID",
  "  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       1180",
  "  TCP    127.0.0.1:47321        0.0.0.0:0              LISTENING       39180",
  "  TCP    127.0.0.1:47321        127.0.0.1:50000        ESTABLISHED     39180",
  "  TCP    127.0.0.1:50000        127.0.0.1:47321        ESTABLISHED     777",
  "  TCP    [::1]:47321            [::]:0                 LISTENING       39180",
  "  TCP    192.168.1.5:47321      0.0.0.0:0              LISTENING       4242",
  "  TCP    127.0.0.1:61000        0.0.0.0:0              LISTENING       5555",
].join("\r\n");

Deno.test("listenersOf finds the process that listens on the port, once", () => {
  assertEquals(listenersOf(NETSTAT, 47321), [39180]);
  assertEquals(listenersOf(NETSTAT, 135), [1180]);
});

Deno.test("listenersOf ignores connections, other addresses and longer port numbers", () => {
  assertEquals(listenersOf(NETSTAT, 50000), []);
  assertEquals(listenersOf(NETSTAT, 6100), []);
  assertEquals(listenersOf(NETSTAT, 61000), [5555]);
});

Deno.test("listenersOf reads nothing from text that is not a table", () => {
  for (const text of ["", "\n\n", "LISTENING", "a b c d e", "x".repeat(100_000)]) {
    assertEquals(listenersOf(text, 47321), []);
  }
  const hostile = "  TCP    127.0.0.1:47321        0.0.0.0:0              LISTENING       -1\n" +
    "  TCP    127.0.0.1:47321        0.0.0.0:0              LISTENING       __proto__";
  assertEquals(listenersOf(hostile, 47321), []);
});

Deno.test("listenersOf refuses a port that is not a port number", () => {
  for (const port of [0, -1, 65_536, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertThrows(() => listenersOf(NETSTAT, port), ArgumentError);
  }
});

Deno.test("refuseTakenPort answers when the port is free", () => {
  refuseTakenPort([], new Map(), 47321);
});

Deno.test("refuseTakenPort refuses and names the other program and its process", () => {
  const error = assertThrows(
    () => refuseTakenPort([39180], new Map([[39180, "deno.exe"]]), 47321),
    InvalidOperationError,
  );
  assertStringIncludes(error.message, "deno.exe (process 39180)");
  assertStringIncludes(error.message, "47321");
  assertStringIncludes(error.message, "If it is Notorious");
});

Deno.test("refuseTakenPort names a holder it cannot name as a process", () => {
  const error = assertThrows(() => refuseTakenPort([7], new Map(), 47321), InvalidOperationError);
  assertStringIncludes(error.message, "a process (process 7)");
  assertEquals(holderSentence(7, null), "a process (process 7) is listening on the gateway's port");
});

Deno.test("strangersOnPort leaves out the app and what it started", () => {
  assertEquals(strangersOnPort([10, 11, 12], new Set([10, 11])), [12]);
  assertEquals(strangersOnPort([10], new Set([10])), []);
  assert(strangersOnPort([10], new Set()).length === 1);
  assertEquals(strangersOnPort([], new Set([1])), []);
});

Deno.test("listenersOf finds a listener on a Windows that words the state in another language", () => {
  const german = "  TCP    127.0.0.1:47321        0.0.0.0:0              ABH\u00d6REN        321";
  assertEquals(listenersOf(german, 47321), [321]);
});

Deno.test("listenersOf reads IPv4 only: the gateway binds 127.0.0.1", () => {
  const v6 = "  TCP    [::1]:47321            [::]:0                 LISTENING       9";
  assertEquals(listenersOf(v6, 47321), []);
});

Deno.test("ownIdsOf: with parents the app and its descendants, without them the new processes", () => {
  const row = (processId: number, parentProcessId: number): ProcessRow => ({
    processId,
    parentProcessId,
    name: "notorious.exe",
    commandLine: null,
  });
  const withParents = [row(10, 1), row(11, 10), row(12, 11), row(99, 1)];
  assertEquals([...ownIdsOf(withParents, 10, true, new Set())].toSorted(), [10, 11, 12]);
  // The task list has no parents (0): the other copy, running before, is not the run's own.
  const listed = [row(10, 0), row(11, 0), row(99, 0)];
  assertEquals([...ownIdsOf(listed, 10, false, new Set([99]))].toSorted(), [10, 11]);
  assertEquals(strangersOnPort([11, 99], ownIdsOf(listed, 10, false, new Set([99]))), [99]);
});
