/**
 * @module
 * The crash log on the crash screens (#1272): an answered entry as the facts Details shows,
 * every part of the app said for a person, the pager's "1 of 3", and the Crash reports row of
 * Settings, with hostile entries shown as text. What the screens do once the log answers (the
 * checks, Previous and Next, Clear) is played in their stories, which run in a browser.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { CrashLogEntry, CrashLogRead } from "@notorious/protocol/crashLog";
import { translate } from "../src/language.ts";
import { crashReportText, crashRows, type CrashWords, partName } from "../src/crashFacts.ts";
import { entryFacts, isCoreFailure } from "../src/crashLogFacts.ts";
import { BridgeError } from "../src/bridge.ts";
import { FormatError, NotFoundError } from "@notorious/validation/errors";
import { CrashDetails, Pager } from "../src/crashDetails.tsx";
import { CrashScreen } from "../src/crashScreen.tsx";
import { CrashReports } from "../src/crashReports.tsx";

/**
 * The words in English, with times written in UTC so the tests read the same everywhere.
 */
const WORDS: CrashWords = {
  say: translate,
  dateTime: (time) => new Date(time).toISOString().slice(0, 16).replace("T", " "),
};

/**
 * An entry as `app.crash.read` answers it: a board worker that was restarted.
 */
const ENTRY: CrashLogEntry = {
  id: "20261030T234100000Z-core-k3j9x0qa",
  at: "2026-10-30T23:41:00.000Z",
  version: "0.8.0",
  platform: "Windows 11 (26200)",
  part: "board-worker",
  code: "worker.failed",
  did: "restart-worker",
  often: { today: 2, week: 2, month: 2 },
  technical:
    "worker.failed (core, recoverable); did: restart-worker\nProtocolError: the thread stopped",
};

Deno.test("crash log facts: an answered entry is what Details shows", () => {
  const facts = entryFacts(ENTRY);
  assertEquals(facts.version, "0.8.0");
  assertEquals(facts.when, ENTRY.at);
  const rows = Object.fromEntries(crashRows(facts, WORDS));
  assertEquals(rows["What stopped"], "A board worker, which keeps a board open");
  assertEquals(rows["How often"], "2nd time today");
  assertEquals(rows["Version"], "Notorious 0.8.0 on Windows 11 (26200)");
  assertStringIncludes(crashReportText(facts, WORDS), "ProtocolError: the thread stopped");
});

Deno.test("crash log facts: every part of the app is said for a person", () => {
  const parts = [
    "core",
    "board-worker",
    "vault-worker",
    "solve-worker",
    "search-worker",
    "history-worker",
    "page",
    "region",
    "shell",
    "process",
    "agent",
  ];
  const said = parts.map((part) => partName(part, translate));
  for (const [index, words] of said.entries()) {
    assert(words !== parts[index] && words !== "", parts[index]);
  }
  assertEquals(new Set(said).size, parts.length, "each part reads differently");
  for (const word of PROTOTYPE_WORDS) assertEquals(partName(word, translate), word.trim());
});

Deno.test("crash log facts: a hostile entry is shown as text, its home folder as ~", () => {
  const hostile: CrashLogEntry = {
    ...ENTRY,
    part: "<img src=x onerror=alert(1)>",
    technical: "at C:\\Users\\Sam\\x.ts\u202e <script>alert(1)</script>",
  };
  const html = renderToStaticMarkup(
    <CrashDetails words={WORDS} facts={entryFacts(hostile)} onClose={() => {}} technicalOpen />,
  );
  assertFalse(html.includes("<script>"), "markup is escaped");
  assertFalse(html.includes("<img"), "markup is escaped");
  assertFalse(html.includes("Sam"));
  assertFalse(html.includes("\u202e"));
});

Deno.test("crash log facts: a failed call to the core is told by its code, on either script", () => {
  assert(isCoreFailure(new BridgeError("refused")));
  assert(isCoreFailure(new BridgeError("gone", undefined, { cause: new Error("left") })));
  assert(isCoreFailure(new FormatError({ message: "unreadable" })));
  // The second script's copy of the classes is not the first's: an Error with a core failure's
  // code is one, whatever class made it.
  assert(
    isCoreFailure(Object.assign(new Error("from the first script"), { code: "bridge.refused" })),
  );
  assertFalse(isCoreFailure(new NotFoundError()));
  assertFalse(isCoreFailure(new TypeError("a bug in the page")));
  // Hostile: no Error, a code that is no code, or a prototype word as the code.
  assertFalse(isCoreFailure({ code: "bridge.refused" }));
  assertFalse(isCoreFailure("bridge.refused"));
  assertFalse(isCoreFailure(undefined));
  for (const word of PROTOTYPE_WORDS) {
    assertFalse(isCoreFailure(Object.assign(new Error(word), { code: word })), word);
  }
});

Deno.test("pager: 1 of 3 with Previous and Next, nothing for one entry", () => {
  const html = renderToStaticMarkup(
    <Pager index={0} count={3} onMove={() => {}} say={translate} />,
  );
  assertStringIncludes(html, "1 of 3");
  assertStringIncludes(html, "Previous crash");
  assertStringIncludes(html, "Next crash");
  assertEquals(
    renderToStaticMarkup(<Pager index={0} count={1} onMove={() => {}} say={translate} />),
    "",
  );
  assertEquals(
    renderToStaticMarkup(<Pager index={0} count={0} onMove={() => {}} say={translate} />),
    "",
  );
});

Deno.test("crash screens: until the log answers they show what they were given", () => {
  const log = { read: () => new Promise<CrashLogRead>(() => {}) };
  const screen = renderToStaticMarkup(
    <CrashScreen
      words={WORDS}
      facts={{ version: "0.8.0" }}
      done={{ saved: true }}
      log={log}
      onReload={() => {}}
    />,
  );
  assertStringIncludes(screen, "Your work is saved");
  assertFalse(screen.includes("The crash was handled"), "not until the log holds it");
  const details = renderToStaticMarkup(
    <CrashDetails words={WORDS} facts={{ version: "0.8.0" }} log={log} onClose={() => {}} />,
  );
  assertStringIncludes(details, "Notorious 0.8.0");
  assertFalse(details.includes(" of "), "no pager before the log answers");
});

Deno.test("crash reports: the row and its Clear, with nothing said until the log answers", () => {
  const log = {
    read: () => new Promise<CrashLogRead>(() => {}),
    clear: () => new Promise<CrashLogRead>(() => {}),
  };
  const html = renderToStaticMarkup(<CrashReports log={log} words={WORDS} />);
  assertStringIncludes(html, "Crash reports");
  assertStringIncludes(html, "Kept on this computer only, the last 50. Nothing is sent anywhere.");
  assertStringIncludes(html, ">Clear<");
  const readOnly = renderToStaticMarkup(<CrashReports log={{ read: log.read }} words={WORDS} />);
  assertFalse(readOnly.includes(">Clear<"), "no Clear without a way to clear");
});

Deno.test("crash reports: the count is said for the language", () => {
  assertEquals(translate("crash.reportsCount", { count: 0 }), "None on this computer");
  assertEquals(translate("crash.reportsCount", { count: 1 }), "1 on this computer");
  assertEquals(translate("crash.reportsCount", { count: 50 }), "50 on this computer");
  assertEquals(translate("crash.position", { index: 2, count: 3 }), "2 of 3");
});
