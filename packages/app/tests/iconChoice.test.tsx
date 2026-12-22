import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { IconChoice, keptLook, knownTone } from "../src/iconChoice.tsx";
import { entryMenu } from "../src/vaultHome/homeEntryMenu.tsx";
import { IconDialog, NameDialog, nameDialogLook } from "../src/vaultHome/nameDialog.tsx";
import { VaultHome } from "../src/vaultHome/vaultHome.tsx";
import type { AppSnapshot, TreeEntry } from "../src/types.ts";

const PROJECT: TreeEntry = {
  id: "1@1",
  kind: "project",
  name: "Japan trip 2027",
  parent: null,
  index: 0,
  documentId: null,
  icon: "plane",
  tone: "blue",
};

Deno.test("keptLook: the folder and no color are kept as the default", () => {
  assertEquals(keptLook("folder", "none"), { icon: null, tone: null });
  assertEquals(keptLook("plane", "blue"), { icon: "plane", tone: "blue" });
  assertEquals(keptLook("", "purple"), { icon: null, tone: null });
});

Deno.test("knownTone: only the kit's tones are drawn", () => {
  assertEquals(knownTone("blue"), "blue");
  for (const tone of [null, undefined, "", "Blue", "__proto__", "purple"]) {
    assertEquals(knownTone(tone), undefined);
  }
});

Deno.test("icon choice: the button shows the icon chosen, in both themes", () => {
  for (const theme of ["light", "dark"]) {
    const html = renderToStaticMarkup(
      <div data-theme={theme}>
        <IconChoice
          look={{ icon: "plane", tone: "blue" }}
          onChange={() => {}}
          anchor="story-icon"
        />
      </div>,
    );
    assertStringIncludes(html, "Change icon");
  }
});

Deno.test("New project offers the icon; Change icon offers the picker", () => {
  const dialog = renderToStaticMarkup(
    <NameDialog
      {...nameDialogLook({ kind: "project", name: "" }, [])}
      onClose={() => {}}
      onDone={async () => {}}
    />,
  );
  assertStringIncludes(dialog, "Icon");
  assertStringIncludes(dialog, "Change icon");
  const picker = renderToStaticMarkup(
    <IconDialog entry={PROJECT} onClose={() => {}} onDone={() => {}} />,
  );
  assertStringIncludes(picker, "Change icon for Japan trip 2027");
});

Deno.test("a project's menu has Change icon where icons can be changed; a board's never does", () => {
  const changed: string[] = [];
  const handlers = {
    open: () => {},
    rename: () => {},
    changeIcon: (entry: TreeEntry) => changed.push(entry.name),
    remove: () => {},
  };
  const project = entryMenu(PROJECT, handlers);
  project.find((item) => item.label === "Change icon")?.run?.();
  assertEquals(changed, ["Japan trip 2027"]);
  const board = entryMenu({ ...PROJECT, kind: "board", documentId: "x" }, handlers);
  assert(!board.some((item) => item.label === "Change icon"));
});

Deno.test("Home titles its page with the project's name", () => {
  const app: AppSnapshot = {
    vault: { id: "v", name: "My vault", path: "C:\\v" },
    entries: [PROJECT],
    recent: [],
    defaultLocation: "C:\\",
    person: "Sam",
  };
  const html = renderToStaticMarkup(
    <VaultHome
      app={app}
      actions={{
        createProject: () => Promise.resolve(null),
        createBoard: async () => {},
        rename: async () => {},
        remove: () => Promise.resolve(null),
        restore: async () => {},
        openBoard: () => {},
        closeVault: () => {},
      }}
    />,
  );
  assertStringIncludes(html, "Japan trip 2027");
});
