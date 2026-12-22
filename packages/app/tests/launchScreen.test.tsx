import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { launchLine, LaunchScreen, launchStatus, SLOW_LAUNCH_MS } from "../src/launchScreen.tsx";

Deno.test("launch: the mark alone at first, then what is opening after 1.5 seconds", () => {
  assertEquals(SLOW_LAUNCH_MS, 1_500);
  assertEquals(launchStatus(0, "My vault"), undefined);
  assertEquals(launchStatus(1_499, "My vault"), undefined);
  assertEquals(launchStatus(1_500, "My vault"), "Opening My vault");
  assertEquals(launchStatus(60_000, null), "Opening Notorious");
});

Deno.test("launch: before the vault's name is known, the line names the app", () => {
  assertEquals(launchLine(null), "Opening Notorious");
  assertEquals(launchLine(""), "Opening Notorious");
  assertEquals(launchLine("  "), "Opening Notorious");
  assertEquals(launchLine("Archive 2025"), "Opening Archive 2025");
});

Deno.test("launch: the screen draws the mark in both themes, and a hostile name as text", () => {
  for (const theme of ["light", "dark"]) {
    const html = renderToStaticMarkup(
      <div data-theme={theme}>
        <LaunchScreen vault="My vault" />
      </div>,
    );
    assertStringIncludes(html, "Notorious");
  }
  const hostile = renderToStaticMarkup(<LaunchScreen vault="<img src=x onerror=alert(1)>" />);
  assert(!hostile.includes("<img"));
});
