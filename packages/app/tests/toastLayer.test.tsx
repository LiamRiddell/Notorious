import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { Nui } from "@notorious/ui/kit";
import {
  anyModalOpen,
  MODAL_SELECTOR,
  type PartFinder,
  ToastBand,
  ToastLayer,
} from "../src/toastLayer.tsx";
import { HomeToasts } from "../src/homeToasts.tsx";
import { holdFor } from "../src/toastHold.ts";
import { undoShown } from "../src/vaultHome/homeEntryMenu.tsx";

/**
 * A page that answers the modal selector with `found`, recording what it was asked.
 */
function pageWith(found: object | null): PartFinder & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    querySelector: (selector: string) => {
      asked.push(selector);
      return found;
    },
  };
}

const nothing = () => {};

const HOME = {
  shelved: false,
  exported: null,
  dismissExported: nothing,
  deleted: null,
  undo: nothing,
  dismissDeleted: nothing,
};

Deno.test("anyModalOpen: true only when a part marked aria-modal is on the page", () => {
  const open = pageWith({});
  assert(anyModalOpen(open));
  assertEquals(open.asked, [MODAL_SELECTOR]);
  assert(!anyModalOpen(pageWith(null)));
});

Deno.test("anyModalOpen: a non-modal peek or popover never counts", () => {
  // The selector asks for aria-modal="true" exactly: a peek marked aria-modal="false" is not one.
  assertEquals(MODAL_SELECTOR, '[aria-modal="true"]');
});

Deno.test("ToastBand: shelved draws nothing; otherwise the toast, in a slot of the one stack", () => {
  const toast = <Nui.Toast title="Notorious 0.12.0 is ready" />;
  assertEquals(renderToStaticMarkup(<ToastBand shelved>{toast}</ToastBand>), "");
  const shown = renderToStaticMarkup(<ToastBand shelved={false}>{toast}</ToastBand>);
  assertStringIncludes(shown, "Notorious 0.12.0 is ready");
  // The stack (fixed, pointer-free) places it; the slot takes the pointer (TOAST_AND_BANNER_CSS).
  assertStringIncludes(shown, 'class="nui-toast-slot"');
  assert(!shown.includes("bottom-6"), "no toast places itself");
  assert(!shown.includes(`data-toast-slot="" role`), "no status role unless asked");
  const status = renderToStaticMarkup(<ToastBand shelved={false} role="status">{toast}</ToastBand>);
  assertStringIncludes(status, `data-toast-slot="" role="status"`);
});

Deno.test("ToastLayer: off the page no dialog is known, so the toast shows", () => {
  const html = renderToStaticMarkup(
    <ToastLayer>
      <Nui.Toast title="Some changes couldn't be read and were skipped" />
    </ToastLayer>,
  );
  assertStringIncludes(html, "Some changes couldn&#x27;t be read and were skipped");
});

Deno.test("HomeToasts: an export and a delete show together, so Undo is always offered", () => {
  const html = renderToStaticMarkup(
    <HomeToasts
      {...HOME}
      exported={{ summary: "Exported Trip budget", folder: "C:\\Exports" }}
      showFolder={nothing}
      deleted="Packing list"
    />,
  );
  assertStringIncludes(html, "Exported Trip budget");
  assertStringIncludes(html, "Show in File Explorer");
  assertStringIncludes(html, "Deleted Packing list");
  assertStringIncludes(html, "Undo");
});

Deno.test("HomeToasts: each alone, nothing when neither, nothing while shelved", () => {
  const exported = renderToStaticMarkup(
    <HomeToasts {...HOME} exported={{ summary: "Exported Japan", folder: "C:\\" }} />,
  );
  assertStringIncludes(exported, "Exported Japan");
  assert(!exported.includes("Undo"), "no Undo without a delete");
  assert(!exported.includes("Show in File Explorer"), "no Explorer where the window has none");
  const deleted = renderToStaticMarkup(<HomeToasts {...HOME} deleted="Budget" />);
  assertStringIncludes(deleted, "Deleted Budget");
  assertEquals(renderToStaticMarkup(<HomeToasts {...HOME} />), "");
  assertEquals(
    renderToStaticMarkup(
      <HomeToasts
        {...HOME}
        shelved
        exported={{ summary: "Exported Japan", folder: "C:\\" }}
        deleted="Budget"
      />,
    ),
    "",
  );
});

Deno.test("HomeToasts: script-shaped and oversized names are text, never markup", () => {
  const html = renderToStaticMarkup(
    <HomeToasts {...HOME} deleted={`<img src=x onerror=alert(1)>${"a".repeat(10_000)}`} />,
  );
  assert(!html.includes("<img"), "the name is escaped");
  assertStringIncludes(html, "&lt;img");
});

Deno.test("Home's Undo toast stays as long as any toast with an action: twice the hold", () => {
  assertEquals(holdFor(true), 2 * holdFor(false));
  assertEquals(holdFor(true), 14_000);
});

Deno.test("undoShown: the toast names its own removal while it is listed, whatever is newest (#1194)", () => {
  const pending = { name: "Budget", removal: "r1" };
  assertEquals(undoShown(pending, [{ id: "r1" }]), "Budget");
  // Another writer's newer removal sits in front; the toast still offers Budget's.
  assertEquals(undoShown(pending, [{ id: "r2" }, { id: "r1" }]), "Budget");
  // Restored from Recently deleted, or dropped as old: the toast goes.
  assertEquals(undoShown(pending, [{ id: "r2" }]), null);
  assertEquals(undoShown(pending, []), null);
  assertEquals(undoShown(null, [{ id: "r1" }]), null);
});

Deno.test("undoShown: look-alike, prototype-named and oversized ids never match another removal", () => {
  const near = { name: "A", removal: "r1" };
  assertEquals(undoShown(near, [{ id: "r1 " }, { id: "R1" }, { id: "г" + "1" }]), null);
  assertEquals(undoShown({ name: "A", removal: "__proto__" }, [{ id: "constructor" }]), null);
  const long = "x".repeat(10_000);
  assertEquals(undoShown({ name: long, removal: long }, [{ id: long }]), long);
  const many = Array.from({ length: 100 }, (_, index) => ({ id: `r${index + 2}` }));
  assertEquals(undoShown(near, many), null);
});
