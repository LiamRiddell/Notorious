/**
 * @module
 * Remove model's confirmation (#1192, #1281), the AI agent plugin's (ADR-0382): an alert dialog
 * with Remove drawn as destructive, which is what makes the kit's Dialog start focus on Cancel, so
 * Enter on arrival keeps the model. Cancel comes first and Remove last, the primary on the right.
 * Drawing it removes and cancels nothing, and a model's name that looks like an action or like
 * markup is text. The app's other confirmations are checked in its confirmFocus.test.tsx.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import { RemoveModelConfirm } from "../src/agentModels.tsx";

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
 * Checks the markup is an alert dialog whose first action is Cancel and whose last, Remove, is
 * destructive: the case in which the kit starts focus on Cancel, with the primary on the right.
 */
function expectGuarded(html: string, label: string): void {
  assert(html.includes('role="alertdialog"'), `${label}: an alert dialog`);
  assert(html.includes('data-destructive="true"'), `${label}: marked destructive`);
  assertEquals(actionButtons(html), [
    { value: "Cancel", variant: "outline" },
    { value: "Remove", variant: "destructive" },
  ], `${label}: Cancel first, then Remove, destructive`);
}

Deno.test("remove model: destructive, so focus starts on Cancel, with Remove last", () => {
  const html = renderToStaticMarkup(
    <RemoveModelConfirm model="model-1" onRemove={() => {}} onCancel={() => {}} />,
  );
  expectGuarded(html, "remove model");
});

Deno.test("remove model: drawing the confirmation removes and cancels nothing", () => {
  let calls = 0;
  const count = () => {
    calls++;
  };
  renderToStaticMarkup(<RemoveModelConfirm model="m" onRemove={count} onCancel={count} />);
  assertEquals(calls, 0);
});

Deno.test("remove model: names that look like the actions or like markup leave the guard alone", () => {
  const names = [
    "Cancel",
    "Remove",
    '<button value="Cancel">',
    "<img src=x onerror=alert(1)>",
    "Cаncel", // a Cyrillic a, a look-alike of Cancel
    "x".repeat(10_000),
    ...PROTOTYPE_WORDS,
  ];
  for (const name of names) {
    const html = renderToStaticMarkup(
      <RemoveModelConfirm model={name} onRemove={() => {}} onCancel={() => {}} />,
    );
    expectGuarded(html, `model "${name.slice(0, 20)}"`);
    assert(!html.includes("<img"), "the model name is text");
  }
});
