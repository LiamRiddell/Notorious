import { assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { Onboarding } from "../src/onboarding.tsx";
import { MAX_PROJECT_NAME, NameDialog, nameDialogLook } from "../src/vaultHome/nameDialog.tsx";
import type { AppSnapshot, TreeEntry } from "../src/types.ts";

const APP: AppSnapshot = {
  vault: { id: "01JB8Q00000000000000000VLT", name: "My vault", path: "C:\\Vaults\\My vault" },
  entries: [],
  recent: [],
  defaultLocation: "C:\\Vaults",
  person: "Sam",
};

const ACTIONS = {
  move: () => {},
  createVault: () => Promise.resolve(),
  openVault: () => Promise.resolve(),
  createProject: () => Promise.resolve(null),
  finish: () => {},
  setUpAgents: () => {},
};

const project = (name: string): TreeEntry => ({
  id: "1@1",
  kind: "project",
  name,
  parent: null,
  index: 0,
  documentId: null,
});

/**
 * The `maxlength` the markup gives the input `id`, or null when it has none.
 */
function limitOf(html: string, id: string): number | null {
  const input = html.match(new RegExp(`<input[^>]*id="${id}"[^>]*>`))?.[0] ?? "";
  const limit = input.match(/maxLength="(\d+)"|maxlength="(\d+)"/);
  const digits = limit?.[1] ?? limit?.[2];
  return digits === undefined ? null : Number(digits);
}

Deno.test("onboarding step 3: the name keeps Home's limit of 120 (#1197)", () => {
  for (const theme of ["light", "dark"]) {
    const html = renderToStaticMarkup(
      <div data-theme={theme}>
        <Onboarding app={APP} state={{ step: 3, board: null }} actions={ACTIONS} />
      </div>,
    );
    assertEquals(limitOf(html, "onboard-project"), MAX_PROJECT_NAME, theme);
  }
  assertEquals(MAX_PROJECT_NAME, 120, "S-PROJECT-NEW says 120");
});

Deno.test("onboarding step 3: the longest first project renames on Home without losing characters", () => {
  const names = [
    "x".repeat(MAX_PROJECT_NAME),
    // 60 emoji are 120 UTF-16 units, the way the field counts them.
    "🙂".repeat(MAX_PROJECT_NAME / 2),
    // A look-alike, a direction override and prototype names stay plain text.
    `${"\uFF0F\u202E".repeat(10)}${"y".repeat(MAX_PROJECT_NAME - 20)}`,
    "__proto__",
    "constructor",
  ];
  for (const name of names) {
    const look = nameDialogLook({ kind: "rename", entry: project(name), name }, [project(name)]);
    assertEquals(look.maxLength, MAX_PROJECT_NAME, name);
    assertEquals(name.length <= (look.maxLength ?? 0), true, `${name} fits`);
    const html = renderToStaticMarkup(
      <NameDialog {...look} onClose={() => {}} onDone={async () => {}} />,
    );
    assertStringIncludes(html, `value="${name}"`, "the whole name is in the field");
  }
});

Deno.test("onboarding step 3: script-shaped names are shown as text, never markup", () => {
  const name = "<script>alert(1)</script>";
  const look = nameDialogLook({ kind: "rename", entry: project(name), name }, [project(name)]);
  const html = renderToStaticMarkup(
    <NameDialog {...look} onClose={() => {}} onDone={async () => {}} />,
  );
  assertEquals(html.includes("<script>"), false);
  assertStringIncludes(html, "&lt;script&gt;");
});
