import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { crashFacts, CrashNotice, crashNoticeTitle } from "../src/crashNotice.tsx";
import { copyText } from "../src/clipboardText.ts";
import { lostName, Onboarding } from "../src/onboarding.tsx";
import type { AppSnapshot } from "../src/types.ts";

Deno.test("crash: the session marker gives Details the version and when the session began", () => {
  assertEquals(crashFacts({ startedAt: "2026-10-06T09:00:00.000Z" }, "0.3.0"), {
    version: "0.3.0",
    when: "2026-10-06T09:00:00.000Z",
  });
});

Deno.test("crash: the toast shows after a crash only, with Details", () => {
  const html = renderToStaticMarkup(
    <CrashNotice crash={{ startedAt: "2026-10-06T09:00:00.000Z" }} version="0.3.0" />,
  );
  assertStringIncludes(html, "Notorious closed unexpectedly. Your work was saved.");
  assertStringIncludes(html, "Details");
  assertEquals(renderToStaticMarkup(<CrashNotice crash={null} version="0.3.0" />), "");
  assertEquals(renderToStaticMarkup(<CrashNotice crash={undefined} version="0.3.0" />), "");
});

Deno.test("crash: after Windows restarted Notorious, the toast says it restarted (#1276)", () => {
  const crash = { startedAt: "2026-10-30T11:00:00.000Z", restarted: true };
  const html = renderToStaticMarkup(<CrashNotice crash={crash} version="0.8.0" />);
  assertStringIncludes(html, "Notorious closed unexpectedly and restarted. Your work was saved.");
  assertStringIncludes(html, "Details");
  // Calm words only: never a stack, a code or a path on screen.
  for (const word of ["process.ended", "Error", "restart-app", "\\"]) {
    assertEquals(html.includes(word), false, word);
  }
  // Details still starts from what the marker knows.
  assertEquals(crashFacts(crash, "0.8.0"), { version: "0.8.0", when: crash.startedAt });
});

Deno.test("crash: the toast's words follow restarted exactly, never a look-alike value", () => {
  const startedAt = "2026-10-30T11:00:00.000Z";
  assertEquals(crashNoticeTitle({ startedAt, restarted: true }), "crashNotice.restarted");
  assertEquals(crashNoticeTitle({ startedAt }), "crashNotice.title");
  assertEquals(crashNoticeTitle({ startedAt, restarted: false }), "crashNotice.title");
  assertEquals(crashNoticeTitle({ startedAt, restarted: undefined }), "crashNotice.title");
});

Deno.test("crash: before there is a vault the toast does not say work was saved (#3971)", () => {
  const startedAt = "2026-10-30T11:00:00.000Z";
  assertEquals(crashNoticeTitle({ startedAt }, false), "crashNotice.noVault");
  assertEquals(
    crashNoticeTitle({ startedAt, restarted: true }, false),
    "crashNotice.restartedNoVault",
  );
  // With a vault, or when the caller does not say, the words are the ones that held before.
  assertEquals(crashNoticeTitle({ startedAt }, true), "crashNotice.title");
  assertEquals(crashNoticeTitle({ startedAt, restarted: true }), "crashNotice.restarted");
  const crash = { startedAt };
  const none = renderToStaticMarkup(<CrashNotice crash={crash} version="0.3.0" hasVault={false} />);
  assertStringIncludes(none, "Notorious closed unexpectedly.");
  assertEquals(none.includes("saved"), false);
  const restarted = renderToStaticMarkup(
    <CrashNotice crash={{ startedAt, restarted: true }} version="0.3.0" hasVault={false} />,
  );
  assertStringIncludes(restarted, "Notorious closed unexpectedly and restarted.");
  assertEquals(restarted.includes("saved"), false);
  const kept = renderToStaticMarkup(<CrashNotice crash={crash} version="0.3.0" hasVault />);
  assertStringIncludes(kept, "Your work was saved.");
});

const APP: AppSnapshot = {
  vault: null,
  entries: [],
  recent: [],
  defaultLocation: "C:\\Users\\Sam\\Documents\\Notorious",
  person: "Sam",
};

const ACTIONS = {
  createVault: () => Promise.resolve(),
  openVault: () => Promise.resolve(),
  createProject: () => Promise.resolve(null),
  move: () => {},
  finish: () => {},
  setUpAgents: () => {},
};

Deno.test("lost app data: Welcome offers the vault it found, and says the vaults are untouched", () => {
  const folder = "C:\\Users\\Sam\\Documents\\Notorious\\My vault";
  const html = renderToStaticMarkup(
    <Onboarding
      app={{ ...APP, lostVault: folder }}
      state={{ step: 1, board: null }}
      actions={ACTIONS}
    />,
  );
  assertStringIncludes(html, "Notorious forgot where your vaults are");
  assertStringIncludes(html, "Open My vault");
  assertStringIncludes(html, "Open another vault");
  const first = renderToStaticMarkup(
    <Onboarding app={APP} state={{ step: 1, board: null }} actions={ACTIONS} />,
  );
  assert(!first.includes("forgot"));
  assertStringIncludes(first, "Get started");
});

Deno.test("lost app data: a folder's name is its last part, whatever the separators", () => {
  assertEquals(lostName("C:\\Users\\Sam\\Documents\\Notorious\\My vault"), "My vault");
  assertEquals(lostName("/home/sam/Notorious/My vault/"), "My vault");
  assertEquals(lostName("My vault"), "My vault");
  const hostile = renderToStaticMarkup(
    <Onboarding
      app={{ ...APP, lostVault: "C:\\<img src=x onerror=alert(1)>" }}
      state={{ step: 1, board: null }}
      actions={ACTIONS}
    />,
  );
  assert(!hostile.includes("<img"));
});

Deno.test("copyText: copied when the clipboard takes it, failed otherwise, never a rejection", async () => {
  const written: string[] = [];
  const ok = { writeText: (text: string) => Promise.resolve(void written.push(text)) };
  assertEquals(await copyText(ok, "the report"), "copied");
  assertEquals(written, ["the report"]);
  assertEquals(await copyText(undefined, "the report"), "failed");
  const refused = {
    writeText: () => Promise.reject(new DOMException("denied", "NotAllowedError")),
  };
  assertEquals(await copyText(refused, "the report"), "failed");
  const throws = {
    writeText: (): Promise<void> => {
      throw new TypeError("no clipboard here");
    },
  };
  assertEquals(await copyText(throws, "the report"), "failed");
  const huge = "x".repeat(1_000_000);
  assertEquals(await copyText(ok, huge), "copied", "a long report is copied whole");
  assertEquals(written.at(-1)?.length, 1_000_000);
});
