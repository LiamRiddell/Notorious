/**
 * @module
 * The failure screen (#1191, #1221) is the crash screen (#1282): it takes the window only when the
 * core cannot be reached, says Notorious crashed with the work saved, offers Details then Reload,
 * and keeps the core's reason for Details' technical details. The reason it shows is read through
 * `noticeText`, so a hostile or oversized one is cut and never thrown.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { CoreFailure, failureFacts } from "../src/coreFailure.tsx";
import { partName, technicalText } from "../src/crashFacts.ts";
import { MAX_NOTICE, noticeText } from "../src/navigation.ts";
import { useAppStore } from "../src/store/appStore.ts";

/**
 * The failure screen's markup for `message`, in `theme`.
 */
function drawn(message: string, theme = "light"): string {
  return renderToStaticMarkup(
    <div data-theme={theme}>
      <CoreFailure message={message} onRetry={() => {}} version="0.7.0" />
    </div>,
  );
}

Deno.test("CoreFailure: the crash screen with the work saved, Details then Reload, in both themes", () => {
  for (const theme of ["light", "dark"]) {
    const html = drawn("The core stopped answering.", theme);
    assertStringIncludes(html, "Notorious crashed");
    assertStringIncludes(html, "Your work is saved");
    // Without the crash log, only what is known is checked off.
    assertFalse(html.includes("The crash was handled"));
    assertFalse(html.includes("A report is on this computer"));
    assert(html.indexOf(">Details<") < html.indexOf(">Reload<"), "the primary on the right");
    // The reason waits in Details, not on the screen.
    assertFalse(html.includes("The core stopped answering."));
  }
});

Deno.test("CoreFailure: hostile: a script-shaped or prototype-named reason is never drawn as markup", () => {
  const html = drawn("<img src=x onerror=alert(1)>");
  assert(!html.includes("<img"), "a reason cannot carry markup");
  for (const word of PROTOTYPE_WORDS) assertStringIncludes(drawn(word), "Notorious crashed");
});

Deno.test("CoreFailure: the reason the app gives it is cut, and any thrown value reads as one", () => {
  // The app hands `fail` what `noticeText` makes of the refusal, which never throws, even for an
  // object with no prototype that String() cannot convert.
  for (const value of VALUE_EDGES) assertEquals(noticeText(value), "That could not be done.");
  const long = noticeText(new Error("x".repeat(100_000)));
  assertEquals([...long].length, MAX_NOTICE);
  assertStringIncludes(drawn(long), "Notorious crashed");
});

Deno.test("CoreFailure: for a page that could not read the core, the screen is calm and Details name the page with a technical fact", () => {
  const message = "The core's state does not fit what this page reads";
  const html = renderToStaticMarkup(
    <CoreFailure message={message} part="page" onRetry={() => {}} version="0.7.0" />,
  );
  assertStringIncludes(html, "Notorious crashed");
  assertStringIncludes(html, "Your work is saved");
  assertStringIncludes(html, ">Reload<");
  assertFalse(html.includes(message), "the technical fact waits in Details");
  const facts = failureFacts({ message, part: "page", onRetry: () => {} }, "2026-12-07T01:00:00Z");
  assertEquals(facts.part, "page");
  // Said by its catalog key, it is the page's words, not the core's.
  assertEquals(partName(facts.part, (key) => key), "crash.partPage");
  assertStringIncludes(technicalText(facts), message);
  // Without a part, the core is what stopped.
  assertEquals(failureFacts({ message, onRetry: () => {} }, "").part, "core");
});

Deno.test("the app passes the failure's part to the crash screen, and the store keeps it", async () => {
  const source = await Deno.readTextFile(new URL("../src/app/app.tsx", import.meta.url));
  assertStringIncludes(source, "state.failurePart");
  assertStringIncludes(source, "part={failurePart}");
  useAppStore.getState().fail("The core stopped");
  assertEquals(useAppStore.getState().failurePart, "core");
  useAppStore.getState().fail("It did not read", "page");
  assertEquals(useAppStore.getState().failurePart, "page");
  useAppStore.setState({ failure: null, failurePart: "core" });
});
