/**
 * @module
 * The button order rule (#1281): in a row of buttons the primary is the last, on the right, and a
 * right-to-left page mirrors the row. `rowActions` and `rowButtons` put a row written primary
 * first into the order it is drawn; the sweep at the end draws the app's dialogs, banners and
 * toasts and reads their buttons from the markup. Where a row lands on a real page, mirrored too,
 * the stories' check reads (storybook/harness/buttonOrder.ts).
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import { rowActions, rowButtons } from "../src/buttonRow.tsx";
import { stepActions } from "../src/onboarding.tsx";
import { CloseConfirm } from "../src/closeConfirm.tsx";
import { ForgetVaultConfirm } from "../src/forgetVaultConfirm.tsx";
import { ReachBanner, ReachDialog } from "../src/vaultHealth.tsx";
import { UpdateToast } from "../src/whatsNew.tsx";
import { BoardDetailsDialog } from "../src/boardDetails.tsx";
import { Dialog } from "../src/overlays.tsx";
import type { VaultHealth } from "../src/types.ts";

/**
 * The kit Button variants that mark a row's primary.
 */
const PRIMARY = ["default", "destructive"];

/**
 * Every labeled kit Button in the markup, in order, as its words and its variant. Icon-only
 * buttons (a dialog's close button) are tools, not actions, and are left out.
 */
function labeledButtons(html: string): { label: string; variant: string }[] {
  const found: { label: string; variant: string }[] = [];
  for (const match of html.matchAll(/<button([^>]*)>(.*?)<\/button>/g)) {
    const attributes = match[1] ?? "";
    if (!attributes.includes('data-slot="button"')) continue;
    if (/data-size="icon/.test(attributes)) continue;
    const label = (match[2] ?? "").replace(/<[^>]*>/g, "").trim();
    found.push({ label, variant: /data-variant="([^"]*)"/.exec(attributes)?.[1] ?? "" });
  }
  return found;
}

/**
 * Checks no button that is not a primary comes after a primary in the markup.
 */
function expectPrimaryLast(html: string, what: string): void {
  const buttons = labeledButtons(html);
  const first = buttons.findIndex((button) => PRIMARY.includes(button.variant));
  assert(first >= 0, `${what}: has a primary`);
  const after = buttons.slice(first).filter((button) => !PRIMARY.includes(button.variant));
  assertEquals(after, [], `${what}: nothing after the primary`);
}

Deno.test("row order: two actions written primary first are drawn the other way round", () => {
  assertEquals(rowActions(["Save", "Cancel"]), [
    { label: "Cancel", value: "Cancel", variant: "outline" },
    { label: "Save", value: "Save", variant: "default" },
  ]);
});

Deno.test("row order: the others come before the primary by falling weight, the heaviest nearest", () => {
  const labels = rowActions(["Locate", "Try again", "Close vault"]).map((action) => action.label);
  assertEquals(labels, ["Close vault", "Try again", "Locate"]);
});

Deno.test("row order: one action is the primary; none is an empty row", () => {
  assertEquals(rowActions(["Got it"]), [{ label: "Got it", value: "Got it", variant: "default" }]);
  assertEquals(rowActions([]), []);
  assertEquals(rowButtons([]), []);
});

Deno.test("row order: a destructive row draws its primary destructive, and named variants stay", () => {
  assertEquals(rowActions(["Remove", "Cancel"], "destructive").map((action) => action.variant), [
    "outline",
    "destructive",
  ]);
  const named = rowActions([
    { label: "Save", value: "submit", disabled: true, loading: true },
    { label: "Cancel", value: "cancel", variant: "ghost" },
  ]);
  assertEquals(named, [
    { label: "Cancel", value: "cancel", variant: "ghost" },
    { label: "Save", value: "submit", variant: "default", disabled: true, loading: true },
  ]);
});

Deno.test("row order: the list written is left as it was", () => {
  const written = Object.freeze(["Save", "Cancel"]);
  rowActions(written);
  assertEquals([...written], ["Save", "Cancel"]);
});

Deno.test("row order: hostile labels are carried as words, never as markup or a key", () => {
  const labels = [
    ...PROTOTYPE_WORDS,
    "<img src=x onerror=alert(1)>",
    "Cаncel", // a Cyrillic a, a look-alike of Cancel
    "x".repeat(10_000),
    "",
  ];
  const ordered = rowActions(labels);
  assertEquals(ordered.length, labels.length);
  assertEquals(ordered.at(-1)?.label, labels[0]);
  assertEquals(ordered.map((action) => action.value), [...labels].reverse());
  const html = renderToStaticMarkup(<div>{rowButtons(labels)}</div>);
  assert(!html.includes("<img"), "a script-shaped label is text");
  assert(!Object.hasOwn(Object.prototype, "value"), "no prototype was written");
});

Deno.test("row buttons: drawn in order, the primary last, with its value", () => {
  const html = renderToStaticMarkup(<div>{rowButtons(["Try the sample", "New project"])}</div>);
  assertEquals(labeledButtons(html), [
    { label: "New project", variant: "outline" },
    { label: "Try the sample", variant: "default" },
  ]);
  assertStringIncludes(html, 'value="Try the sample"');
  assert(!html.includes('type="submit"'), "a row outside a form submits nothing");
});

/**
 * The click handler of each Button `rowButtons` drew, or null for one that has none.
 */
function clickHandlers(nodes: readonly ReactNode[]): ((() => void) | null)[] {
  return nodes.map((node) => {
    if (!isValidElement<{ onClick?: () => void }>(node)) return null;
    return node.props.onClick ?? null;
  });
}

Deno.test("row buttons: a press reports the action's value; a submit button leaves it to the form", () => {
  const pressed: string[] = [];
  const plain = rowButtons(
    [{ label: "Create", value: "new" }, { label: "Cancel", value: "cancel" }],
    { onAction: (value) => pressed.push(value) },
  );
  for (const handler of clickHandlers(plain)) handler?.();
  assertEquals(pressed, ["cancel", "new"]);
  const form = rowButtons(["Save", "Cancel"], {
    submit: true,
    onAction: (value) => pressed.push(value),
  });
  const handlers = clickHandlers(form);
  assertEquals(handlers.at(-1), null, "the submit button has no click handler of its own");
  const html = renderToStaticMarkup(<form>{form}</form>);
  assertEquals((html.match(/type="submit"/g) ?? []).length, 1);
  assert(html.indexOf(">Cancel<") < html.indexOf('type="submit"'), "the submit is last");
  // A row with no handler still draws, and a press does nothing.
  for (const handler of clickHandlers(rowButtons(["Close"]))) handler?.();
});

Deno.test("row buttons: small rows draw small buttons", () => {
  const html = renderToStaticMarkup(<div>{rowButtons(["Retry", "Later"], { size: "sm" })}</div>);
  assertEquals((html.match(/data-size="sm"/g) ?? []).length, 2);
});

Deno.test("onboarding: a step with two ways hands the kit its secondary first", () => {
  assertEquals(stepActions("Get started", "Open an existing vault"), {
    primary: {
      label: "Open an existing vault",
      value: "Open an existing vault",
      variant: "outline",
    },
    secondary: { label: "Get started", value: "Get started", variant: "default" },
  });
  assertEquals(stepActions("Create vault"), {
    primary: { label: "Create vault", value: "Create vault", variant: "default" },
  });
});

const MOVED: VaultHealth = { saveProblem: null, diskFull: false, skipped: [], reach: "moved" };
const DENIED: VaultHealth = { ...MOVED, reach: "denied" };

Deno.test("sweep: every confirmation draws Cancel first and its action last", () => {
  const warning = { title: "Close Notorious?", description: "Changes will be lost." };
  const drawn: [string, string][] = [
    [
      "close",
      renderToStaticMarkup(
        <CloseConfirm warning={warning} onClose={() => {}} onCancel={() => {}} />,
      ),
    ],
    [
      "forget",
      renderToStaticMarkup(<ForgetVaultConfirm name="A" onRemove={() => {}} onCancel={() => {}} />),
    ],
  ];
  for (const [what, html] of drawn) {
    expectPrimaryLast(html, what);
    assertEquals(labeledButtons(html)[0]?.label, "Cancel", `${what}: Cancel first`);
  }
});

Deno.test("sweep: the unreachable vault's dialog and banner end on their primary", () => {
  const rows = [
    renderToStaticMarkup(<ReachDialog health={MOVED} vault="My vault" onAction={() => {}} />),
    renderToStaticMarkup(
      <ReachDialog health={DENIED} vault="My vault" canShow onAction={() => {}} />,
    ),
    renderToStaticMarkup(<ReachBanner health={MOVED} vault="My vault" onAction={() => {}} />),
  ];
  for (const [index, html] of rows.entries()) expectPrimaryLast(html, `reach ${index}`);
  assertEquals(labeledButtons(rows[0] ?? "").map((button) => button.label), [
    "Close vault",
    "Try again",
    "Locate",
  ]);
});

Deno.test("sweep: the update toast, board details and a form dialog end on their primary", () => {
  const toast = renderToStaticMarkup(
    <UpdateToast update={{ state: "ready", version: "0.12.0" }} onRestart={() => {}} />,
  );
  expectPrimaryLast(toast, "update toast");
  assert(toast.indexOf(">Later<") < toast.indexOf(">Restart now<"), "Later, then Restart now");
  const source = {
    name: "Trip",
    project: null,
    documentId: null,
    summary: undefined,
    vaultPath: "C:\\Vault",
  };
  const details = renderToStaticMarkup(
    <BoardDetailsDialog source={source} explorer={() => {}} onClose={() => {}} />,
  );
  expectPrimaryLast(details, "board details");
  const form = renderToStaticMarkup(
    <Dialog title="Rename" submit="Rename" onClose={() => {}} onSubmit={() => {}}>
      <input />
    </Dialog>,
  );
  expectPrimaryLast(form, "form dialog");
  assert(form.indexOf(">Cancel<") < form.indexOf('type="submit"'), "Cancel, then the submit");
});

Deno.test("row buttons: focusPrimary gives the primary alone autoFocus", () => {
  const nodes = rowButtons(["Locate", "Try again", "Close vault"], { focusPrimary: true });
  const focused = nodes.map((node) =>
    isValidElement<{ autoFocus?: boolean }>(node) && node.props.autoFocus === true
  );
  assertEquals(focused, [false, false, true]);
  const plain = rowButtons(["Locate", "Close vault"]).map((node) =>
    isValidElement<{ autoFocus?: boolean }>(node) && node.props.autoFocus === true
  );
  assertEquals(plain, [false, false]);
});
