/**
 * @module
 * The crash screen and its Details (#1282): what each shows from the facts it is given, the rows
 * and cards left out without their data, the report Copy report copies, the address "Tell us on
 * GitHub" opens, and every text from outside cleaned (hostile, oversized, bidirectional, a home
 * folder in a path) so it is shown as text and names no person.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { BridgeError } from "../src/bridge.ts";
import { reported } from "./reportsHeard.ts";
import { renderToStaticMarkup } from "react-dom/server";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { translate } from "../src/language.ts";
import {
  cleanText,
  cleanVersion,
  type CrashFacts,
  crashReportText,
  crashRows,
  type CrashWords,
  howOften,
  ISSUE_ADDRESS,
  issueAddress,
  keepsHappening,
  MAX_FIELD,
  MAX_TECHNICAL,
  partName,
  technicalText,
} from "../src/crashFacts.ts";
import { shortenHome } from "@notorious/validation/errors";
import { CrashDetails, openIssue, trackUnopened } from "../src/crashDetails.tsx";
import { CrashLinkNotice } from "../src/crashLinkNotice.tsx";
import { CrashScreen } from "../src/crashScreen.tsx";
import { copyText } from "../src/clipboardText.ts";

/**
 * The words in English, with times written in UTC so the tests read the same everywhere.
 */
const WORDS: CrashWords = {
  say: translate,
  dateTime: (time) => new Date(time).toISOString().slice(0, 16).replace("T", " "),
};

/**
 * Everything the crash log will know about a crash that keeps repeating.
 */
const FULL: CrashFacts = {
  version: "0.7.0",
  when: "2026-10-30T23:41:00.000Z",
  part: "core",
  platform: "Windows 11 (26200)",
  often: { today: 3, week: 3, month: 4 },
  technical:
    "CoreFailed: the core stopped\n    at BoardActor.apply (file:///C:/Users/Sam/AppData/Local/Notorious/app/core.js:48211:19)",
};

/**
 * The crash screen's markup for `facts`.
 */
function screen(facts: CrashFacts, done = { saved: true, handled: true, report: true }): string {
  return renderToStaticMarkup(
    <CrashScreen words={WORDS} facts={facts} done={done} onReload={() => {}} />,
  );
}

/**
 * Details' markup for `facts`, its technical details open.
 */
function details(facts: CrashFacts, outcome?: "idle" | "copied" | "failed"): string {
  return renderToStaticMarkup(
    <CrashDetails words={WORDS} facts={facts} onClose={() => {}} technicalOpen outcome={outcome} />,
  );
}

Deno.test("crash screen: the title, the line with its link, the three checks, then Details and Reload", () => {
  const html = screen({ version: "0.7.0" });
  assertStringIncludes(html, "<h1");
  assertStringIncludes(html, "Notorious crashed");
  assertStringIncludes(html, "If this keeps happening, ");
  assertStringIncludes(html, "tell us on GitHub");
  for (
    const check of ["Your work is saved", "The crash was handled", "A report is on this computer"]
  ) {
    assertStringIncludes(html, check);
  }
  assertStringIncludes(html, "Every change is kept in your vault.");
  // The primary is on the right: Details comes first in the row, Reload after it (#1281).
  assert(html.indexOf(">Details<") < html.indexOf(">Reload<"), "Details, then Reload");
  assertFalse(html.includes("This keeps happening"), "no repeat card without a count");
});

Deno.test("crash screen: a check is drawn only when it is true, and the card only with one", () => {
  const saved = screen({ version: "0.7.0" }, { saved: true, handled: false, report: false });
  assertStringIncludes(saved, "Your work is saved");
  assertFalse(saved.includes("The crash was handled"));
  assertFalse(saved.includes("A report is on this computer"));
  const none = screen({ version: "0.7.0" }, { saved: false, handled: false, report: false });
  assertFalse(none.includes("What Notorious did"), "no checklist card at all");
  assertStringIncludes(none, "Reload");
});

Deno.test("crash screen: a repeating crash shows the card in place of the line", () => {
  const html = screen(FULL);
  assertStringIncludes(html, "This keeps happening");
  assertStringIncludes(html, "3 crashes today. Telling us helps us fix it.");
  assertStringIncludes(html, "Tell us on GitHub");
  assertFalse(html.includes("If this keeps happening"), "the line gives way to the card");
  const week = screen({ version: "0.7.0", often: { today: 1, week: 4, month: 4 } });
  assertStringIncludes(week, "4 crashes this week.");
});

Deno.test("crash screen: Details open from the start draws the dialog over it", () => {
  const html = renderToStaticMarkup(
    <CrashScreen words={WORDS} facts={FULL} onReload={() => {}} details="folded" />,
  );
  assertStringIncludes(html, "What happened");
  assertStringIncludes(html, "Technical details");
});

Deno.test("details: the four rows, the repeat card, the technical details, then Close and Copy report", () => {
  const html = details(FULL);
  assertStringIncludes(html, "Saved on this computer only. Nothing from your vault is in it");
  for (const label of ["What stopped", "How often", "When", "Version"]) {
    assertStringIncludes(html, label);
  }
  assertStringIncludes(html, "The core, which runs your boards");
  assertStringIncludes(html, "3rd time today");
  assertStringIncludes(html, "2026-10-30 23:41");
  assertStringIncludes(html, "Notorious 0.7.0 on Windows 11 (26200)");
  assertStringIncludes(html, "This keeps happening");
  assertStringIncludes(html, "file:///~/AppData/Local/Notorious/app/core.js");
  assertFalse(html.includes("Sam"), "the home folder names no person");
  assert(html.indexOf(">Close<") < html.indexOf(">Copy report<"), "Close, then Copy report");
});

Deno.test("details: what the session marker knows today leaves the other rows and the card out", () => {
  const html = details({ version: "0.7.0", when: "2026-10-06T09:00:00.000Z" });
  assertStringIncludes(html, "When");
  assertStringIncludes(html, "Notorious 0.7.0");
  for (
    const missing of ["What stopped", "How often", "This keeps happening", "Technical details"]
  ) {
    assertFalse(html.includes(missing), missing);
  }
  const nothing = details({ version: "not a version!", when: "never" });
  assertFalse(nothing.includes("Version"));
  assertFalse(nothing.includes(">When<"));
});

Deno.test("details: Copy report reads Copied with a spoken line, or a warning when the clipboard refused", () => {
  const idle = details(FULL);
  assertFalse(idle.includes("Copied"));
  const copied = details(FULL, "copied");
  assertStringIncludes(copied, ">Copied<");
  assertStringIncludes(copied, "Copied to the clipboard.");
  const failed = details(FULL, "failed");
  assertStringIncludes(failed, "Couldn&#x27;t copy the report");
  assertStringIncludes(failed, "Copy report", "the button stays, to try again");
});

Deno.test("report: everything Details shows, as text, and a refusing clipboard is an honest failure", async () => {
  const report = crashReportText(FULL, WORDS);
  assertEquals(report.split("\n").slice(0, 5), [
    "What happened",
    "What stopped: The core, which runs your boards",
    "How often: 3rd time today",
    "When: 2026-10-30 23:41",
    "Version: Notorious 0.7.0 on Windows 11 (26200)",
  ]);
  assertStringIncludes(report, "Technical details\nCoreFailed: the core stopped");
  assertFalse(report.includes("Sam"));
  const refusing = {
    writeText: () => Promise.reject(new DOMException("denied", "NotAllowedError")),
  };
  assertEquals(await copyText(refusing, report), "failed");
});

Deno.test("how often: the shortest true phrase, or nothing without counts", () => {
  const say = translate;
  assertEquals(howOften({ today: 3, week: 5, month: 9 }, say), "3rd time today");
  assertEquals(howOften({ today: 2, week: 2, month: 2 }, say), "2nd time today");
  assertEquals(howOften({ today: 1, week: 2, month: 2 }, say), "2nd time this week");
  assertEquals(howOften({ today: 1, week: 1, month: 5 }, say), "5th time in 30 days");
  assertEquals(howOften({ today: 1, week: 1, month: 1 }, say), "First time in 30 days");
  assertEquals(howOften(undefined, say), null);
  assertEquals(howOften({ today: 0, week: 0, month: 0 }, say), null);
});

Deno.test("keeps happening: 2 or more today, or 3 or more in 7 days", () => {
  assertEquals(keepsHappening({ today: 2, week: 2, month: 2 }), { count: 2, span: "today" });
  assertEquals(keepsHappening({ today: 1, week: 3, month: 3 }), { count: 3, span: "week" });
  assertEquals(keepsHappening({ today: 1, week: 2, month: 9 }), null);
  assertEquals(keepsHappening(undefined), null);
});

Deno.test("keeps happening: hostile counts read as none, and a huge one is held", () => {
  // The crash log is read through a schema later; here a bad count must still never break.
  for (const value of [...NUMERIC_EDGES, -3, 2.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    if (Number.isInteger(value) && value > 0) continue;
    const often = { today: value, week: value, month: value };
    assertEquals(keepsHappening(often), null, String(value));
    assertEquals(howOften(often, translate), null, String(value));
  }
  assertEquals(keepsHappening({ today: 1e12, week: 0, month: 0 }), { count: 9_999, span: "today" });
});

Deno.test("part: the known parts are said for a person, any other is shown cleaned", () => {
  assertEquals(partName("core", translate), "The core, which runs your boards");
  assertEquals(partName("page", translate), "The window, which draws your boards");
  assertEquals(partName("process", translate), "Notorious itself");
  assertEquals(partName(undefined, translate), "");
  for (const word of PROTOTYPE_WORDS) assertEquals(partName(word, translate), word.trim());
  assertEquals([...partName("x".repeat(10_000), translate)].length, MAX_FIELD);
});

Deno.test("clean text: bidirectional and control characters go, tabs and line breaks stay", () => {
  assertEquals(cleanText("a\u202Eb\u2066c\u200Fd", 100), "abcd");
  assertEquals(cleanText("line\u0000one\u0007\nline\ttwo\u009B", 100), "lineone\nline\ttwo");
  assertEquals(cleanText(42, 100), "");
  assertEquals(cleanText(null, 100), "");
  for (const edge of TEXT_EDGES) assert(cleanText(edge, 50).length <= 51, JSON.stringify(edge));
  const long = cleanText("😀".repeat(MAX_TECHNICAL + 10), MAX_TECHNICAL);
  assertEquals([...long].length, MAX_TECHNICAL, "cut by characters, never mid-pair");
  assert(long.endsWith("…"));
});

Deno.test("home folders: shortened to ~ on Windows, macOS and Linux, whatever the case or slashes", () => {
  assertEquals(shortenHome("C:\\Users\\Sam\\AppData\\x.js"), "~\\AppData\\x.js");
  assertEquals(
    shortenHome("file:///C:/Users/example/AppData/core.js:1:2"),
    "file:///~/AppData/core.js:1:2",
  );
  assertEquals(shortenHome("d:\\USERS\\Ann Lee\\x"), "~\\x", "a name with a space, in any case");
  assertEquals(shortenHome("C:/Users/Ann/a\nC:/Users/Bo/b"), "~/a\n~/b", "each line on its own");
  assertEquals(shortenHome("/Users/sam/Library/x"), "~/Library/x");
  assertEquals(
    shortenHome("at f (/home/sam/notorious/core.js:3:5)"),
    "at f (~/notorious/core.js:3:5)",
  );
  assertEquals(shortenHome("/srv/home/x and /opt/app"), "/srv/home/x and /opt/app");
});

Deno.test("technical: a very long stack is cut, script-shaped text stays text", () => {
  const stack = `<script>alert(1)</script>\n${"    at f (file:///x.js:1:1)\n".repeat(50_000)}`;
  const technical = technicalText({ version: "0.7.0", technical: stack });
  assertEquals([...technical].length, MAX_TECHNICAL);
  const html = details({ version: "0.7.0", technical: stack });
  assertFalse(html.includes("<script>"), "markup is drawn as text");
  assertStringIncludes(html, "&lt;script&gt;");
  const hostilePart = details({ version: "0.7.0", part: "<img src=x onerror=alert(1)>" });
  assertFalse(hostilePart.includes("<img"));
});

Deno.test("rows: a hostile or prototype-named part never breaks the rows or the prototype", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      crashRows({ version: word, part: word, platform: word, when: word }, WORDS);
      crashReportText({ version: word, technical: word }, WORDS);
    }
  });
});

Deno.test("issue: the new issue's address carries the version only", () => {
  const address = issueAddress("0.7.0", translate);
  assertEquals(address, `${ISSUE_ADDRESS}?title=${encodeURIComponent("Notorious 0.7.0 crashed")}`);
  assert(address.startsWith("https://github.com/LiamRiddell/Notorious/issues/new?"));
  // A version that is not one, or carries more, is left out rather than sent.
  for (const version of ["", "0.7.0&body=secret", "C:\\Users\\Sam", "<x>", ...PROTOTYPE_WORDS]) {
    const odd = issueAddress(version, translate);
    assertEquals(odd, `${ISSUE_ADDRESS}?title=${encodeURIComponent("Notorious crashed")}`, version);
  }
  assertEquals(cleanVersion("0.8.0-beta.1+windows"), "0.8.0-beta.1+windows");
  assertEquals(cleanVersion("v".repeat(41)), "");
});

Deno.test("issue: an opener that refuses, throws or is missing never throws back", async () => {
  const opened: string[] = [];
  openIssue((address) => opened.push(address), "0.7.0", translate);
  assertEquals(opened.length, 1);
  const refusals = await reported(() => {
    openIssue(() => Promise.reject(new BridgeError("refused")), "0.7.0", translate);
    openIssue(undefined, "0.7.0", translate);
  });
  assertEquals(refusals, [], "a core that refuses is no failure of the page's");
  // An opener that throws, at once or later, is the page's own failure: the watchdog hears it.
  const failures = await reported(() => {
    openIssue(
      () => {
        throw new Error("no binding");
      },
      "0.7.0",
      translate,
    );
    openIssue(() => Promise.reject(new TypeError("a bug")), "0.7.0", translate);
  });
  assertEquals(failures.map((failure) => failure instanceof Error ? failure.message : failure), [
    "no binding",
    "a bug",
  ]);
});

Deno.test("trackUnopened: an address the system declined, or the core refused, is handed back to show (ADR-0676)", async () => {
  const unopened: string[] = [];
  const hear = (address: string) => unopened.push(address);
  // Opened, or an opener that answers nothing the page can read as declined: nothing to show.
  for (const answer of [{ shown: true }, undefined, null, "yes", 7, {}, { shown: "false" }]) {
    await trackUnopened(() => Promise.resolve(answer), hear)?.("https://a.co/");
  }
  assertEquals(unopened, []);
  // The system declined it.
  await trackUnopened(() => Promise.resolve({ shown: false }), hear)?.("https://a.co/declined");
  // The core refused it, or did not answer.
  await trackUnopened(() => Promise.reject(new BridgeError("no links here")), hear)?.(
    "https://a.co/refused",
  );
  assertEquals(unopened, ["https://a.co/declined", "https://a.co/refused"]);
  // No opener, no tracking.
  assertEquals(trackUnopened(undefined, hear), undefined);
});

Deno.test("trackUnopened: a failure of the page's own is thrown on, not shown as an address", async () => {
  const unopened: string[] = [];
  const failures = await reported(() => {
    openIssue(
      trackUnopened(() => Promise.reject(new TypeError("a bug")), (a) => unopened.push(a)),
      "0.7.0",
      translate,
    );
  });
  assertEquals(unopened, []);
  assertEquals(failures.map((failure) => failure instanceof Error ? failure.message : failure), [
    "a bug",
  ]);
  // Through openIssue, a declined press is told and reports nothing.
  const quiet = await reported(() => {
    openIssue(
      trackUnopened(() => Promise.resolve({ shown: false }), (a) => unopened.push(a)),
      "0.7.0",
      translate,
    );
  });
  assertEquals(quiet, []);
  assertEquals(unopened.length, 1);
  assertStringIncludes(unopened[0] ?? "", ISSUE_ADDRESS);
});

Deno.test("crash screen: an address that was not opened is shown whole to copy, in plain words", () => {
  const address = issueAddress("0.7.0", translate);
  const html = renderToStaticMarkup(
    <CrashScreen
      words={WORDS}
      facts={FULL}
      done={{ saved: true }}
      onReload={() => {}}
      unopened={address}
    />,
  );
  assertStringIncludes(html, "Couldn&#x27;t open your browser. You can copy the address instead.");
  assertStringIncludes(html, ISSUE_ADDRESS);
  assertStringIncludes(html, "Copy address");
  // Nothing of the kind before a press.
  const calm = renderToStaticMarkup(
    <CrashScreen words={WORDS} facts={FULL} done={{ saved: true }} onReload={() => {}} />,
  );
  assertFalse(calm.includes("Copy address"));
  assertFalse(calm.includes("Couldn&#x27;t open your browser"));
});

Deno.test("crash screen: hostile: the address is text, never markup, and the outcome words follow the clipboard", () => {
  const hostile = `https://a.co/"><img src=x onerror=alert(1)>`;
  const html = renderToStaticMarkup(
    <CrashLinkNotice address={hostile} say={translate} />,
  );
  assertFalse(html.includes("<img"));
  assertStringIncludes(html, "&lt;img");
  const copied = renderToStaticMarkup(
    <CrashLinkNotice address="https://a.co/" say={translate} outcome="copied" />,
  );
  assertStringIncludes(copied, "Copied to the clipboard.");
  const refused = renderToStaticMarkup(
    <CrashLinkNotice address="https://a.co/" say={translate} outcome="failed" />,
  );
  assertStringIncludes(refused, "Select the address and press Ctrl+C instead.");
  assertFalse(refused.includes("Copied to the clipboard."));
});
