import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { ForgetVaultConfirm, forgetVaultWording } from "../src/forgetVaultConfirm.tsx";

Deno.test("forgetVaultWording: names the vault and says it is forgotten on this device only", () => {
  const listed = forgetVaultWording("Archive 2025", false);
  assertEquals(listed.title, "Remove Archive 2025 from this list?");
  assertStringIncludes(listed.description, "forgets Archive 2025 on this device only");
  assertStringIncludes(listed.description, "Its folder and everything in it stay where they are");
  assert(!listed.description.includes("closes"), "a vault not open is not closed");
  const open = forgetVaultWording("My vault", true);
  assertStringIncludes(open.description, "closes My vault and forgets it on this device only");
});

Deno.test("forgetVaultWording: odd names are carried as they are, never cut or reworded", () => {
  const long = "x".repeat(100);
  assertStringIncludes(forgetVaultWording(long, false).title, long);
  assertStringIncludes(forgetVaultWording("__proto__", false).title, "__proto__");
  assertStringIncludes(forgetVaultWording("Wörk ✓", false).title, "Wörk ✓");
});

Deno.test("ForgetVaultConfirm: Cancel then Remove, the primary last, and nothing removed by drawing", () => {
  let removed = 0;
  const html = renderToStaticMarkup(
    <ForgetVaultConfirm name="Archive 2025" onRemove={() => removed++} onCancel={() => {}} />,
  );
  assertStringIncludes(html, "Remove Archive 2025 from this list?");
  // The primary is the last of the row, on the right (#1281), and drawn as destructive.
  assert(html.indexOf(">Cancel<") < html.indexOf(">Remove<"), "Cancel first, then Remove");
  assertStringIncludes(html, 'data-variant="destructive"');
  assertEquals(removed, 0);
});

Deno.test("ForgetVaultConfirm: a script-shaped vault name is drawn as text", () => {
  const html = renderToStaticMarkup(
    <ForgetVaultConfirm
      name="<img src=x onerror=alert(1)>"
      onRemove={() => {}}
      onCancel={() => {}}
    />,
  );
  assert(!html.includes("<img"), "the name is escaped");
});
