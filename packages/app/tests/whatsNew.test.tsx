import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import {
  sheetSections,
  UpdateFailed,
  updateMenuEntries,
  UpdateToast,
  WhatsNewSheet,
  whatsNewTitle,
} from "../src/whatsNew.tsx";
import type { WhatsNew } from "../src/types.ts";

const NOTES: WhatsNew = {
  version: "0.12.0",
  sections: [{ title: "Added", items: ["Notorious keeps running in the tray."] }],
  unseen: true,
};

Deno.test("what's new: the sheet names the version and lists the notes, in both themes", () => {
  assertEquals(whatsNewTitle("0.12.0"), "What's new in 0.12.0");
  assertEquals(sheetSections(NOTES), [
    { title: "Added", items: ["Notorious keeps running in the tray."] },
  ]);
  for (const theme of ["light", "dark"]) {
    const html = renderToStaticMarkup(
      <div data-theme={theme}>
        <WhatsNewSheet notes={NOTES} onDone={() => {}} />
      </div>,
    );
    assertStringIncludes(html, "What&#x27;s new in 0.12.0");
    assertStringIncludes(html, "Notorious keeps running in the tray.");
    assertStringIncludes(html, "Got it");
  }
});

Deno.test("what's new: hostile notes show as text", () => {
  const html = renderToStaticMarkup(
    <WhatsNewSheet
      notes={{ version: "1.0.0", sections: [{ title: "<b>", items: ["<img src=x>"] }] }}
      onDone={() => {}}
    />,
  );
  assert(!html.includes("<img") && !html.includes("<b>"));
});

Deno.test("updates: the main menu offers Restart to update first, then What's new", () => {
  const runs: string[] = [];
  const actions = { restart: () => runs.push("restart"), whatsNew: () => runs.push("notes") };
  const ready = updateMenuEntries({ state: "ready", version: "0.12.0" }, NOTES, actions);
  assertEquals(ready.map((entry) => entry.label), ["Restart to update (0.12.0)", "What's new"]);
  for (const entry of ready) entry.run?.();
  assertEquals(runs, ["restart", "notes"]);
  assertEquals(updateMenuEntries({ state: "none" }, null, actions), []);
  assertEquals(
    updateMenuEntries({ state: "failed", version: "0.12.0", reason: "x" }, NOTES, actions)
      .map((entry) => entry.label),
    ["What's new"],
  );
});

Deno.test("updates: the toast shows only when one is ready, with Restart now and Later", () => {
  const html = renderToStaticMarkup(
    <UpdateToast update={{ state: "ready", version: "0.12.0" }} onRestart={() => {}} />,
  );
  assertStringIncludes(html, "Notorious 0.12.0 is ready");
  assertStringIncludes(html, "Restart now");
  assertStringIncludes(html, "Later");
  assertEquals(
    renderToStaticMarkup(<UpdateToast update={{ state: "none" }} onRestart={() => {}} />),
    "",
  );
  assertEquals(renderToStaticMarkup(<UpdateToast update={undefined} onRestart={() => {}} />), "");
});

Deno.test("updates: About says a failed update could not install, with Try again", () => {
  const html = renderToStaticMarkup(
    <UpdateFailed
      update={{ state: "failed", version: "0.12.0", reason: "The download was cut short." }}
      onRetry={() => {}}
    />,
  );
  assertStringIncludes(html, "Couldn&#x27;t install 0.12.0");
  assertStringIncludes(html, "The download was cut short.");
  assertStringIncludes(html, "Try again");
  assertEquals(
    renderToStaticMarkup(<UpdateFailed update={{ state: "none" }} onRetry={() => {}} />),
    "",
  );
});

const RELEASE = {
  state: "ready",
  version: "0.12.0",
  page: "https://github.com/LiamRiddell/Notorious/releases/tag/v0.12.0",
} as const;

Deno.test("updates: a release found by the update check offers Download first, not a restart (#1203)", () => {
  const runs: string[] = [];
  const actions = { restart: () => runs.push("install"), whatsNew: () => runs.push("notes") };
  const entries = updateMenuEntries(RELEASE, NOTES, actions);
  assertEquals(entries.map((entry) => entry.label), ["Download Notorious 0.12.0", "What's new"]);
  assertEquals(entries[0]?.icon, "download");
  entries[0]?.run?.();
  assertEquals(runs, ["install"]);
});

Deno.test("updates: the toast for a release says where it is downloaded, with Download and Later", () => {
  const html = renderToStaticMarkup(<UpdateToast update={RELEASE} onRestart={() => {}} />);
  assertStringIncludes(html, "Notorious 0.12.0 is ready");
  assertStringIncludes(html, "release page opens in your browser");
  assertStringIncludes(html, "Download");
  assertStringIncludes(html, "Later");
  assert(!html.includes("Restart now"), "nothing restarts");
  assert(!html.includes("installs when Notorious restarts"));
});

Deno.test("updates: a hostile page or version is never shown as markup or a link", () => {
  const hostile = {
    state: "ready",
    version: "<img src=x onerror=alert(1)>",
    page: "javascript:alert(1)",
  } as const;
  const html = renderToStaticMarkup(<UpdateToast update={hostile} onRestart={() => {}} />);
  assert(!html.includes("<img"), "the version is text");
  assert(!html.includes("javascript:"), "the page is never put in the window");
  const entries = updateMenuEntries(hostile, null, { restart: () => {}, whatsNew: () => {} });
  assertEquals(entries.length, 1);
});
