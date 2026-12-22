import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { boardsIn, freshName, joinPath, samePresence } from "../module.ts";
import { VaultHome } from "../src/vaultHome/vaultHome.tsx";
import { folderProblem, splitFolder, Welcome } from "../src/welcome.tsx";
import { BridgeError } from "../src/bridge.ts";
import type { AppSnapshot, PresenceEntry, TreeEntry } from "../src/types.ts";

const entry = (
  id: string,
  kind: "project" | "board",
  name: string,
  parent: string | null = null,
): TreeEntry => ({
  id,
  kind,
  name,
  parent,
  index: 0,
  documentId: kind === "board" ? "01JB8Q00000000000000000BRD" : null,
});

const APP: AppSnapshot = {
  vault: {
    id: "01JB8Q00000000000000000VLT",
    name: "My vault",
    path: "C:\\Users\\Sam\\Documents\\Notorious\\My vault",
  },
  entries: [
    entry("1@1", "project", "Japan"),
    entry("2@1", "board", "Trip budget", "1@1"),
    entry("3@1", "board", "Loose ideas"),
  ],
  recent: [],
  defaultLocation: "C:\\Users\\Sam\\Documents\\Notorious",
  person: "Sam",
};

const idle = async () => {};

const ACTIONS = {
  createProject: () => Promise.resolve(null),
  createBoard: idle,
  rename: idle,
  remove: () => Promise.resolve(null),
  restore: idle,
  openBoard: () => {},
  closeVault: () => {},
};

const RECENT = [{
  id: "01JB8Q00000000000000000VLT",
  path: "C:\Users\Sam\Documents\Notorious\My vault",
  name: "My vault",
  lastOpened: "2026-10-05T12:00:00Z",
}];

Deno.test("screens: welcome, the launcher and the vault home render in both themes", () => {
  for (const theme of ["light", "dark"]) {
    const render = (screen: React.ReactNode) =>
      renderToStaticMarkup(<div data-theme={theme}>{screen}</div>);
    const actions = { createVault: idle, openVault: idle, forgetVault: idle, refresh: idle };
    const first = render(<Welcome app={{ ...APP, vault: null }} actions={actions} />);
    assertStringIncludes(first, "Get started");
    assertStringIncludes(first, "Open an existing vault");
    const launcher = render(
      <Welcome app={{ ...APP, vault: null, recent: RECENT }} actions={actions} />,
    );
    assertStringIncludes(launcher, "Recent vaults");
    assertStringIncludes(launcher, "My vault");
    assertStringIncludes(launcher, "Create a new vault");
    const home = render(<VaultHome app={APP} actions={ACTIONS} />);
    assertStringIncludes(home, "Japan");
    assertStringIncludes(home, "Trip budget", "the first project is shown");
    // Home draws no project list of its own (ADR-0565), so no row names the boards in no project.
    assert(!home.includes("Boards in no project"), "no sidebar row of its own");
    assert(
      !home.includes("Loose ideas"),
      "boards in no project are not on the first project's page",
    );
  }
});

Deno.test("screens: a vault with nothing in it offers its first project", () => {
  const home = renderToStaticMarkup(
    <VaultHome app={{ ...APP, entries: [] }} actions={ACTIONS} />,
  );
  assertStringIncludes(home, "Start your first project");
  assert(!home.includes("No projects"), "the panel says it, Home draws no list");
});

Deno.test("screens: hostile names are shown as text", () => {
  const hostile = {
    ...APP,
    entries: [
      entry("1@1", "project", "<img src=x onerror=alert(1)>"),
      entry("2@1", "board", "<script>alert(1)</script>", "1@1"),
    ],
  };
  const home = renderToStaticMarkup(<VaultHome app={hostile} actions={ACTIONS} />);
  assert(!home.includes("<img"));
  assert(!home.includes("<script>"));
  assertStringIncludes(home, "&lt;img");
});

Deno.test("screens: helpers pick boards, fresh names and paths", () => {
  assertEquals(boardsIn(APP.entries, "1@1").map((board) => board.name), ["Trip budget"]);
  assertEquals(boardsIn(APP.entries, null).map((board) => board.name), ["Loose ideas"]);
  assertEquals(freshName("Untitled board", []), "Untitled board");
  assertEquals(
    freshName("Untitled board", ["Untitled board", "Untitled board 2"]),
    "Untitled board 3",
  );
  assertEquals(
    joinPath("C:\\Users\\Sam\\Documents\\Notorious\\", " My vault "),
    "C:\\Users\\Sam\\Documents\\Notorious\\My vault",
  );
  assertEquals(joinPath("/home/sam/Notorious", "My vault"), "/home/sam/Notorious/My vault");
});

Deno.test("presence: the same people in the same places are the same, any change is not", () => {
  const person = (overrides: Partial<PresenceEntry> = {}): PresenceEntry => ({
    session: "s1",
    name: "Sam",
    kind: "person",
    cursor: { x: 10, y: 20 },
    selection: ["a"],
    ...overrides,
  });
  assert(samePresence([], []));
  assert(samePresence([person()], [person()]));
  assert(samePresence([person({ cursor: null })], [person({ cursor: null })]));
  assert(samePresence([person({ cursor: { x: 0, y: 0 } })], [person({ cursor: { x: -0, y: 0 } })]));
  const changes: Partial<PresenceEntry>[] = [
    { session: "s2" },
    { name: "Other" },
    { kind: "agent" },
    { cursor: { x: 11, y: 20 } },
    { cursor: { x: 10, y: 21 } },
    { cursor: null },
    { selection: [] },
    { selection: ["a", "b"] },
    { selection: ["b"] },
    { chat: "hi" },
    { summon: 1 },
    // The part of the board on their screen (#152): gained, moved, resized or lost.
    { view: { x: 0, y: 0, w: 100, h: 50 } },
  ];
  for (const change of changes) {
    assert(!samePresence([person()], [person(change)]), JSON.stringify(change));
    assert(!samePresence([person(change)], [person()]), JSON.stringify(change));
  }
  assert(!samePresence([person({ cursor: null })], [person({ cursor: { x: 0, y: 0 } })]));
  const view = { x: 0, y: 0, w: 100, h: 50 };
  assert(samePresence([person({ view })], [person({ view: { ...view } })]), "the same view");
  for (const moved of [{ x: 1 }, { y: 1 }, { w: 101 }, { h: 51 }]) {
    assert(!samePresence([person({ view })], [person({ view: { ...view, ...moved } })]));
  }
  assert(!samePresence([person()], []), "someone left");
  assert(!samePresence([], [person()]), "someone came");
  const two = [person(), person({ session: "s2" })];
  assert(!samePresence(two, [...two].reverse()), "order counts");
  // A list with a hole where a person should be is not the same list, and never throws.
  const holed: PresenceEntry[] = [];
  holed.length = 1;
  assert(!samePresence([person()], holed), "a hole is not a person");
});

Deno.test("presence: hostile names, ids and huge lists compare without throwing", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
      const entry: PresenceEntry = {
        session: word,
        name: word,
        kind: "agent",
        cursor: null,
        selection: [word],
      };
      assert(samePresence([entry], [{ ...entry, selection: [word] }]));
    }
  });
  const crowd = Array.from({ length: 100_000 }, (_, index): PresenceEntry => ({
    session: `s${index}`,
    name: "Agent",
    kind: "agent",
    cursor: { x: index, y: -index },
    selection: [],
  }));
  assert(samePresence(crowd, crowd.map((entry) => ({ ...entry }))));
  const moved = crowd.map((entry) => ({ ...entry }));
  const last = crowd.at(-1);
  assert(last !== undefined);
  moved[99_999] = { ...last, cursor: { x: 0, y: 0 } };
  assert(!samePresence(crowd, moved));
  for (const value of [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.MAX_VALUE]) {
    const entry: PresenceEntry = {
      session: "s",
      name: "n",
      kind: "person",
      cursor: { x: value, y: value },
      selection: [],
    };
    assert(samePresence([entry], [entry]));
  }
});

Deno.test("presence: one list is the same as itself, and pointers at opposite edges differ", () => {
  const entry = (x: number): PresenceEntry => ({
    session: "s",
    name: "n",
    kind: "agent",
    cursor: { x, y: 0 },
    selection: ["a", "a"],
  });
  const list = [entry(1), entry(2)];
  assert(samePresence(list, list), "the very same list");
  assert(!samePresence([entry(Number.POSITIVE_INFINITY)], [entry(Number.NEGATIVE_INFINITY)]));
  assert(!samePresence([entry(Number.MAX_VALUE)], [entry(Number.POSITIVE_INFINITY)]));
  assert(
    !samePresence([{ ...entry(1), selection: ["a"] }], [entry(1)]),
    "a selection listing one id twice is longer",
  );
});

Deno.test({
  name: "presence: a pointer at a place that is not a number is the same as itself",
  // Regression, now fixed: samePresence (packages/app/src/boardController.ts:71) compares cursors with ===, so
  // a list holding a cursor whose x or y is NaN is never the same as itself. The board then
  // draws the people again on every presence echo instead of skipping it.

  fn: () => {
    const entry: PresenceEntry = {
      session: "s",
      name: "n",
      kind: "person",
      cursor: { x: Number.NaN, y: 0 },
      selection: [],
    };
    assert(samePresence([entry], [entry]));
  },
});

Deno.test("folders: a path splits into its parent and its last folder, on either system", () => {
  const slash = String.fromCodePoint(0x5c);
  assertEquals(splitFolder(["C:", "Users", "Sam", "Photos"].join(slash)), {
    location: ["C:", "Users", "Sam", ""].join(slash),
    name: "Photos",
  });
  assertEquals(splitFolder("/home/sam/Photos/"), { location: "/home/sam/", name: "Photos" });
  assertEquals(splitFolder("Photos"), { location: "", name: "Photos" });
  assertEquals(folderProblem(new BridgeError("no", "not_a_vault")), "not_a_vault");
  assertEquals(folderProblem(new Error("no")), undefined);
});
