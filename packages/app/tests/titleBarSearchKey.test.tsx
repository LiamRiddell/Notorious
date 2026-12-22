/**
 * @module
 * The title bar's Search field names the key that opens it. Search opens the Go to panel
 * (`app.nav.open`, Ctrl+O, ADR-0278 and ADR-0462); Ctrl+K is the link key since ADR-0445, so a
 * field that said Ctrl K sent people to a key that links a block instead.
 */
import { assert, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { AppTitleBar } from "../src/titleBar.tsx";

/**
 * The text of the key caps the Search field draws, tags and spacing left out.
 */
function keyCaps(html: string): string {
  const field = html.match(/<[^>]*nui-title-search[\s\S]*?<\/button>/)?.[0] ?? "";
  return field.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

Deno.test("title bar: the Search field shows Ctrl O, the key that opens the Go to panel", () => {
  const caps = keyCaps(renderToStaticMarkup(<AppTitleBar vault actions={{ search: () => {} }} />));
  assertStringIncludes(caps, "Search");
  assertStringIncludes(caps, "Ctrl O");
  assert(!/\bK\b/.test(caps), `Ctrl K is the link key, not Search: ${caps}`);
});
