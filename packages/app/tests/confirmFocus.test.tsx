/**
 * @module
 * The app's confirmations whose whole job is to stop a slip (#1192): Close anyway and Remove from
 * this list (Remove model is the AI agent plugin's, checked in its package). Each is an alert
 * dialog with its dangerous action drawn as destructive, which is what makes the kit's Dialog start
 * focus on Cancel, so Enter on arrival keeps the window or the vault. Cancel comes first and the dangerous action last, the
 * primary on the right (#1281). Where focus lands in a real page is checked by the
 * stories' play functions; here the markup the kit reads is checked.
 */
import { assert, assertEquals } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import { CloseConfirm } from "../src/closeConfirm.tsx";
import { ForgetVaultConfirm } from "../src/forgetVaultConfirm.tsx";

/**
 * The dialog's footer buttons, in order, as the value each sends and the variant it is drawn in.
 */
function actionButtons(html: string): readonly { value: string; variant: string }[] {
  const footer = html.slice(html.indexOf("nui-dialog__actions"));
  const found: { value: string; variant: string }[] = [];
  for (const match of footer.matchAll(/<button value="([^"]*)"[^>]*data-variant="([^"]*)"/g)) {
    found.push({ value: match[1] ?? "", variant: match[2] ?? "" });
  }
  return found;
}

/**
 * Checks the markup is an alert dialog whose first action is Cancel and whose last, `dangerous`,
 * is destructive: the case in which the kit starts focus on Cancel, with the primary on the right.
 */
function expectGuarded(html: string, dangerous: string, label: string): void {
  assert(html.includes('role="alertdialog"'), `${label}: an alert dialog`);
  assert(html.includes('data-destructive="true"'), `${label}: marked destructive`);
  assertEquals(actionButtons(html), [
    { value: "Cancel", variant: "outline" },
    { value: dangerous, variant: "destructive" },
  ], `${label}: Cancel first, then the dangerous action, destructive`);
}

Deno.test("confirm focus: Close anyway is destructive in a warning dialog, so focus starts on Cancel", () => {
  const html = renderToStaticMarkup(
    <CloseConfirm
      warning={{
        title: "Close Notorious?",
        description: "Changes to My vault can't be saved right now and will be lost.",
      }}
      onClose={() => {}}
      onCancel={() => {}}
    />,
  );
  expectGuarded(html, "Close anyway", "close");
  assert(html.includes('data-tone="warning"'), "close: the warning tone matches its icon");
});

Deno.test("confirm focus: Remove from this list is destructive, for the open vault and another", () => {
  for (const open of [false, true]) {
    const html = renderToStaticMarkup(
      <ForgetVaultConfirm
        name="Archive 2025"
        open={open}
        onRemove={() => {}}
        onCancel={() => {}}
      />,
    );
    expectGuarded(html, "Remove", `forget, open ${String(open)}`);
  }
});

Deno.test("confirm focus: drawing a confirmation removes, closes and cancels nothing", () => {
  let calls = 0;
  const count = () => {
    calls++;
  };
  renderToStaticMarkup(
    <CloseConfirm warning={{ title: "t", description: "d" }} onClose={count} onCancel={count} />,
  );
  renderToStaticMarkup(<ForgetVaultConfirm name="A" onRemove={count} onCancel={count} />);
  assertEquals(calls, 0);
});

Deno.test("confirm focus: names that look like the actions or like markup leave the guard alone", () => {
  const names = [
    "Cancel",
    "Remove",
    "Close anyway",
    '<button value="Cancel">',
    "<img src=x onerror=alert(1)>",
    "Cаncel", // a Cyrillic a, a look-alike of Cancel
    "x".repeat(10_000),
    ...PROTOTYPE_WORDS,
  ];
  for (const name of names) {
    const vault = renderToStaticMarkup(
      <ForgetVaultConfirm name={name} onRemove={() => {}} onCancel={() => {}} />,
    );
    expectGuarded(vault, "Remove", `forget "${name.slice(0, 20)}"`);
    assert(!vault.includes("<img"), "the vault name is text");
    const close = renderToStaticMarkup(
      <CloseConfirm
        warning={{ title: name, description: name }}
        onClose={() => {}}
        onCancel={() => {}}
      />,
    );
    expectGuarded(close, "Close anyway", `close "${name.slice(0, 20)}"`);
  }
});
