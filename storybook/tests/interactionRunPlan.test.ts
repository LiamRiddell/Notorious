/**
 * @module
 * How a story run is planned and made ready (#1403): the command line it reads, the projects it
 * runs and in what order, the browser connection failure it retries, and which processes it
 * counts as browsers an earlier run left behind. Hostile: prototype names and look-alike
 * words as filters, process rows that are not processes, and a person's own browser, a helper
 * and a browser whose run is alive, none of which is ever listed for ending.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { ArgumentError } from "../../packages/validation/errors.ts";
import {
  adviceFor,
  connectionFailed,
  parseRunArguments,
  PIXEL_RATIOS,
  projectPlans,
} from "../scripts/interactionTests.ts";
import {
  didNotAnswer,
  parseProcessRows,
  type ProcessRow,
  staleBrowserIds,
} from "../scripts/browserReady.ts";
import { withPrepared } from "../configuration/viteOptions.ts";

Deno.test("run arguments: words are file filters, and the two options are read by name", () => {
  assertEquals(parseRunArguments([]), {
    filters: [],
    parallel: false,
    pixelRatios: true,
    themes: ["light", "dark"],
    language: "en",
    affected: null,
    shard: null,
    pixelRatio: null,
    storyName: null,
  });
  assertEquals(parseRunArguments(["group.stories", "locked.stories"]).filters, [
    "group.stories",
    "locked.stories",
  ]);
  const options = parseRunArguments(["--parallel", "--skip-pixel-ratios", "note.stories"]);
  assertEquals(options.filters, ["note.stories"]);
  assertEquals([options.parallel, options.pixelRatios], [true, false]);
});

Deno.test("run arguments: a theme flag runs that theme only, --accented the pseudo-language", () => {
  assertEquals(parseRunArguments(["--light"]).themes, ["light"]);
  assertEquals(parseRunArguments(["--dark"]).themes, ["dark"]);
  assertEquals(parseRunArguments(["--dark", "--light"]).themes, ["light", "dark"]);
  assertEquals(parseRunArguments(["--light", "--light"]).themes, ["light"]);
  assertEquals(parseRunArguments(["--accented"]).language, "en-XA");
  assertEquals(parseRunArguments(["--light", "a.stories"]).filters, ["a.stories"]);
  assertEquals(projectPlans(false, ["dark"]).map((plan) => plan.theme), ["dark"]);
  for (const option of ["--mirrored", "--Light", "--theme=light", "--accented=1"]) {
    assertThrows(() => parseRunArguments([option]), ArgumentError, undefined, option);
  }
});

Deno.test("run arguments: hostile: an unknown option is refused; prototype names filter", () => {
  for (const option of ["--serial", "--parallel=1", "--", "--__proto__", "--PARALLEL"]) {
    assertThrows(() => parseRunArguments([option]), ArgumentError, undefined, option);
  }
  for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES].filter((one) => !one.startsWith("--"))) {
    assertEquals(parseRunArguments([word]).filters, [word], JSON.stringify(word));
  }
  assertEquals(Object.getPrototypeOf(parseRunArguments(["x"])), Object.prototype);
});

Deno.test("project plans: each theme at ratio 1, then at the other ratios, in order", () => {
  const all = projectPlans(true);
  assertEquals(all.length, 2 * (1 + PIXEL_RATIOS.length));
  assertEquals(all.map((plan) => plan.ratio), [1, ...PIXEL_RATIOS, 1, ...PIXEL_RATIOS]);
  assertEquals(new Set(all.map((plan) => plan.theme)).size, 2, "both themes");
  const only = projectPlans(false);
  assertEquals(only.map((plan) => plan.ratio), [1, 1]);
  assertEquals(only.map((plan) => plan.theme), [all[0]?.theme, all[3]?.theme]);
});

Deno.test("connection failure: only Vitest's own words about a browser session count", () => {
  const vitest =
    'Failed to connect to the browser session "x" [stories in dark] within the timeout.';
  assert(connectionFailed(["an unrelated error", vitest]));
  assertEquals(connectionFailed([]), false);
  assertEquals(connectionFailed(["a story failed to connect to its port"]), false);
  for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
    assertEquals(connectionFailed([word]), false, JSON.stringify(word));
  }
});

/**
 * A browser process as the listing writes it, with its command line.
 */
function row(id: number, parent: number, name: string, command: string): ProcessRow {
  return { id, parent, name, command };
}

const DRIVEN = "msedge.exe --headless --remote-debugging-pipe --user-data-dir=x";

Deno.test("stale browsers: a driven browser with no parent is listed, nothing else", () => {
  const rows = [
    row(1, 0, "deno.exe", "deno run"),
    row(10, 1, "msedge.exe", DRIVEN),
    row(11, 999, "msedge.exe", DRIVEN),
    row(12, 11, "msedge.exe", `${DRIVEN} --type=renderer`),
    row(13, 999, "msedge.exe", "msedge.exe --profile-directory=Default"),
    row(14, 999, "notepad.exe", DRIVEN),
    row(15, 999, "headless_shell.exe", DRIVEN),
  ];
  assertEquals(staleBrowserIds(rows), [11, 15]);
  assertEquals(staleBrowserIds([]), []);
});

Deno.test("process rows: the listing is read as JSON, one or many, and junk is left out", () => {
  const one = '{"ProcessId":4,"ParentProcessId":1,"Name":"MSEdge.exe","CommandLine":null}';
  assertEquals(parseProcessRows(one), [{ id: 4, parent: 1, name: "msedge.exe", command: "" }]);
  const mixed = `[${one},{"ProcessId":"x"},3,null,{"ProcessId":5}]`;
  assertEquals(parseProcessRows(mixed).length, 1);
  for (const text of ["", "no json", "[1,", "{", ...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
    assertEquals(parseProcessRows(text), [], JSON.stringify(text));
  }
  // A process that claims a prototype name or a huge id is just a row; it is never trusted.
  assertEquals(parseProcessRows('{"ProcessId":1.5,"ParentProcessId":1,"Name":"a"}'), []);
});

Deno.test("helper commands: only a timeout or an abort is a command that did not answer", () => {
  assert(didNotAnswer(new DOMException("timed out", "TimeoutError")));
  assert(didNotAnswer(new DOMException("aborted", "AbortError")));
  assertEquals(didNotAnswer(new TypeError("no such command")), false);
  const others = [null, undefined, "TimeoutError", { name: "TimeoutError" }, ...PROTOTYPE_WORDS];
  for (const value of others) {
    assertEquals(didNotAnswer(value), false, JSON.stringify(value));
  }
});

Deno.test("prepared dependencies: added once to Vite's own list, nothing else changes", () => {
  assertEquals(withPrepared(undefined, ["loro-crdt/base64"]), { include: ["loro-crdt/base64"] });
  const listed = { include: ["react", "loro-crdt/base64"], force: true };
  assertEquals(withPrepared(listed, ["loro-crdt/base64", "x"]), {
    include: ["react", "loro-crdt/base64", "x"],
    force: true,
  });
  assertEquals(listed.include, ["react", "loro-crdt/base64"], "the options given are not changed");
});

Deno.test("prepared dependencies: hostile: what is no options or list is ignored", () => {
  for (const options of [null, 3, "include", [], ...PROTOTYPE_WORDS]) {
    assertEquals(withPrepared(options, ["a"])["include"], ["a"], JSON.stringify(options));
  }
  assertEquals(withPrepared({ include: [1, null, {}, "b"] }, ["a"])["include"], ["b", "a"]);
  assertEquals(withPrepared({ include: "react" }, ["a"])["include"], ["a"]);
});

Deno.test("advice: only the damaged install is named, once, whatever else was reported", () => {
  const damaged = "[UNRESOLVED_IMPORT] Could not resolve '../_browser-chunks/chunk-X.js' in x";
  assertEquals(adviceFor([damaged, damaged, "another error"]).length, 1);
  assert(adviceFor([damaged])[0]?.includes("deno install --frozen"));
  assertEquals(adviceFor([]), []);
  assertEquals(adviceFor(["Could not resolve 'left-pad'"]), []);
  for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
    assertEquals(adviceFor([word]), [], JSON.stringify(word));
  }
});
